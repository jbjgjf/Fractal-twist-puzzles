/**
 * Overall solver performance comparison from the command line: the same
 * runner, phases and ranking as the Lab's "Moves vs. compute" page, with one
 * fresh Node process per solver instead of a fresh browser worker. Node
 * reports each process's peak resident memory, so memory is measured here.
 *
 *   npm run perf:compare -- --system=standard --level=2 --seeds=5 --length=20
 *     [--algorithms=a,b] [--time-limit=120] [--memory-limit=4096]
 *     [--weight=0.001] [--amortize=1] [--order=listed|reversed|shuffled]
 *     [--out=report.json]
 *
 * Re-rank a saved report with other settings, without measuring again
 * (add --markdown for the tables used in the docs):
 *
 *   npm run perf:compare -- --rank=report.json --weight=0 --amortize=100
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { isMoveSystemAvailable, type MoveSystem } from '@menger/engine';
import { listAlgorithms, getAlgorithm } from '@menger/solver-core';
import { isCompleteFor, referenceAlgorithmFor } from '../src/solverCatalog';
import { rankSolvers, type CostSettings } from '../src/performance/ranking';
import { runPerformanceComparison } from '../src/performance/runner';
import type { PerformanceReport, PerformanceSpec, SolverEvaluation } from '../src/performance/protocol';
import { createProcessWorker } from './processWorker';

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key!, rest.join('=') || 'true'] as const;
}));
const number = (key: string, fallback: number): number => {
  const value = args.has(key) ? Number(args.get(key)) : fallback;
  if (!Number.isFinite(value)) throw new Error(`--${key} must be a number.`);
  return value;
};

const defaultTimeLimitS: Record<number, number> = { 1: 60, 2: 120, 3: 900, 4: 1800, 5: 1800 };
const settings: CostSettings = { secondsPerMove: number('weight', 0.001), amortizeOver: number('amortize', 1) };
if (!Number.isInteger(settings.amortizeOver) || settings.amortizeOver < 1) throw new Error('--amortize must be a positive integer.');
if (settings.secondsPerMove < 0) throw new Error('--weight must be zero or positive.');

const ms = (value: number | undefined): string => value === undefined ? '—'
  : value < 1000 ? `${value.toFixed(value < 10 ? 2 : 0)} ms` : value < 600_000 ? `${(value / 1000).toFixed(2)} s` : `${(value / 60_000).toFixed(1)} min`;
const seconds = (value: number): string => ms(value * 1000);
const median = (values: number[]): number | undefined => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const memoryText = (e: SolverEvaluation): string =>
  e.memoryPeak.status === 'measured' ? `${(e.memoryPeak.value.bytes / 2 ** 20).toFixed(0)} MB` : 'not available';
const searchText = (e: SolverEvaluation): string => {
  const solved = e.trials.filter((t) => t.kind === 'prepared' && t.status === 'solved' && t.search.status === 'measured');
  if (!solved.length) return 'not reported';
  const value = (key: 'searches' | 'statesExamined' | 'candidateEvaluations') => median(solved.map((t) => (t.search as { value: Record<typeof key, number> }).value[key]))!;
  return `${value('searches')} / ${value('statesExamined')} / ${value('candidateEvaluations')}`;
};

/** One markdown table per goal group, for the results section of the docs. */
const printMarkdown = (report: PerformanceReport): void => {
  const { spec } = report;
  console.log(`Level ${spec.level}, ${spec.moveSystem}: ${spec.seeds.length} ranked seed(s), cold seed ${spec.coldSeed}, scramble length ${spec.length}; w = ${settings.secondsPerMove} s/move, N = ${settings.amortizeOver}; time limit ${report.limits.timeLimitMs / 1000} s per phase; memory limit ${report.limits.memoryLimitMb ?? 'none'}${report.cancelled ? '; stopped early' : ''}.`);
  const byId = new Map<string, SolverEvaluation>(report.evaluations.map((e) => [e.algorithmId, e]));
  for (const group of rankSolvers(report, settings)) {
    console.log(`\nGoal \`${group.goal}\`:\n`);
    console.log('| Rank | Solver | Success | Cost / problem (prep/N + solve + moves·w) | Cold first total | Preparation | Prepared solve (median) | Moves (median) | Search per solve (median: searches / states / candidates) | Memory peak |');
    console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const s of group.standings) {
      const e = byId.get(s.algorithmId)!;
      const solved = e.trials.filter((t) => t.kind === 'prepared' && t.status === 'solved');
      const cost = s.comparedCost ?? s.ownCost;
      const failures = Object.entries(s.failures).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ');
      console.log(`| ${s.rank}${s.relation === 'tie' ? ' (tie)' : s.relation === 'incomparable' ? ' (incomparable)' : ''} | \`${s.algorithmId}\` | ${s.solved}/${s.problems}${failures ? ` (${failures})` : ''} | ${cost ? `${seconds(cost.totalS)} = ${seconds(cost.preparationShareS)} + ${seconds(cost.solveS)} + ${seconds(cost.movesS)}` : '—'} | ${e.coldTotalMs.status === 'measured' ? ms(e.coldTotalMs.value) : '—'} | ${e.preparation.ms !== undefined ? ms(e.preparation.ms) : e.preparation.status} | ${ms(median(solved.map((t) => t.solveMs!)))} | ${median(solved.map((t) => t.moveCount!)) ?? '—'} | ${searchText(e)} | ${memoryText(e)} |`);
    }
  }
};

const printRanking = (report: PerformanceReport): void => {
  if (args.has('markdown')) { printMarkdown(report); return; }
  const { spec } = report;
  console.log(`\nLevel ${spec.level} · ${spec.moveSystem} · ${spec.seeds.length} ranked seed(s) + cold seed ${spec.coldSeed} · scramble length ${spec.length} · order ${report.solverOrder.join(' > ')}`);
  console.log(`Cost per problem = preparation / ${settings.amortizeOver} + prepared solve + moves × ${settings.secondsPerMove} s/move`);
  console.log(`Memory: ${report.environment.memoryApi}; limit ${report.limits.memoryLimitMb ?? 'none'} MB (${report.environment.memoryLimitEnforcement}).${report.cancelled ? ' STOPPED EARLY.' : ''}`);
  const byId = new Map<string, SolverEvaluation>(report.evaluations.map((e) => [e.algorithmId, e]));
  for (const group of rankSolvers(report, settings)) {
    console.log(`\nGoal: ${group.goal}`);
    for (const s of group.standings) {
      const e = byId.get(s.algorithmId)!;
      const solved = e.trials.filter((t) => t.kind === 'prepared' && t.status === 'solved');
      const cost = s.comparedCost ?? s.ownCost;
      const failures = Object.entries(s.failures).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ');
      const searches = solved.filter((t) => t.search.status === 'measured');
      const search = searches.length
        ? `${median(searches.map((t) => (t.search as { value: { statesExamined: number } }).value.statesExamined))} states/solve`
        : 'search not reported';
      console.log([
        `  ${s.rank}${s.relation === 'tie' ? '=' : s.relation === 'incomparable' ? '?' : '.'} ${s.algorithmId}`,
        `success ${s.solved}/${s.problems}${failures ? ` (${failures})` : ''}`,
        cost ? `cost ${seconds(cost.totalS)} = ${seconds(cost.preparationShareS)} + ${seconds(cost.solveS)} + ${seconds(cost.movesS)}` : 'cost —',
        `cold ${e.coldTotalMs.status === 'measured' ? ms(e.coldTotalMs.value) : '—'}`,
        `prep ${ms(e.preparation.ms)} (${e.preparation.method})`,
        `solve ${ms(median(solved.map((t) => t.solveMs!)))}`,
        `moves ${median(solved.map((t) => t.moveCount!)) ?? '—'}`,
        search,
        `mem ${e.memoryPeak.status === 'measured' ? `${(e.memoryPeak.value.bytes / 2 ** 20).toFixed(0)} MB ${e.memoryPeak.value.kind}` : 'not available'}`,
      ].join(' · '));
      console.log(`      ${s.basis}`);
    }
  }
};

if (args.has('rank')) {
  // A CLI report, or a browser check's file with the page's report under `report`.
  const loaded = JSON.parse(readFileSync(args.get('rank')!, 'utf8')) as PerformanceReport | { report: PerformanceReport };
  printRanking('report' in loaded ? loaded.report : loaded);
} else {
  const moveSystem = (args.get('system') ?? 'standard') as MoveSystem;
  const level = number('level', 2);
  if (!isMoveSystemAvailable(moveSystem, level)) throw new Error(`Level ${level} is not available in the ${moveSystem} system.`);
  const complete = listAlgorithms().filter((a) => isCompleteFor(a, moveSystem, level)).map((a) => a.id);
  const algorithmIds = args.has('algorithms') ? args.get('algorithms')!.split(',') : complete;
  for (const id of algorithmIds) if (!getAlgorithm(id)) throw new Error(`Unknown solver ${id}.`);
  const seedCount = number('seeds', level >= 4 ? 1 : 5);
  const orderArg = args.get('order') ?? 'listed';
  const spec: PerformanceSpec = {
    moveSystem, level, algorithmIds,
    scrambleAlgorithmId: referenceAlgorithmFor(moveSystem, level),
    seeds: Array.from({ length: seedCount }, (_, i) => i + 1),
    coldSeed: seedCount + 1,
    length: number('length', level === 5 ? 3 : 20),
    runOrder: orderArg === 'reversed' ? [...algorithmIds].reverse()
      : orderArg === 'shuffled' ? algorithmIds.map((id) => ({ id, key: Math.random() })).sort((a, b) => a.key - b.key).map(({ id }) => id)
      : algorithmIds,
  };
  const memoryLimitMb = args.has('memory-limit') ? number('memory-limit', 0) : null;
  const heapMb = memoryLimitMb ?? 8192;
  const running = runPerformanceComparison(
    spec,
    { timeLimitMs: number('time-limit', defaultTimeLimitS[level] ?? 120) * 1000, memoryLimitMb },
    {
      runtime: 'node',
      userAgent: `Node ${process.version} (${process.platform} ${process.arch}; ${cpus()[0]?.model ?? 'unknown CPU'}; ${(totalmem() / 2 ** 30).toFixed(0)} GiB; V8 heap cap ${heapMb} MB)`,
      hardwareConcurrency: cpus().length,
      crossOriginIsolated: false,
      memoryLimitEnforcement: memoryLimitMb === null ? 'checked-after-phase' : 'js-heap-capped',
    },
    () => createProcessWorker(heapMb),
    {
      onProgress: (line) => process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${line}\n`),
      declaredGoal: (id) => getAlgorithm(id)?.goal,
    },
  );
  process.once('SIGINT', () => { process.stderr.write('Cancelling…\n'); running.cancel(); });
  const report = await running.done;
  if (args.has('out')) writeFileSync(args.get('out')!, `${JSON.stringify(report, null, 1)}\n`);
  printRanking(report);
}
