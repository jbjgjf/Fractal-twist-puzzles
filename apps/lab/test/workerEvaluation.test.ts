import test from 'node:test';
import assert from 'node:assert/strict';
import { createProcessWorker } from '../scripts/processWorker';
import { rankSolvers } from '../src/performance/ranking';
import { runPerformanceComparison } from '../src/performance/runner';
import type { PerformanceMessage, PerformanceRequest, PerformanceSpec, ProblemInput, TrialRecord, PreparationRecord } from '../src/performance/protocol';

/** One request in a fresh solver process (the CLI's worker); rejects on a reported error. */
const inProcess = (request: PerformanceRequest): Promise<PerformanceMessage[]> => new Promise((resolve, reject) => {
  const messages: PerformanceMessage[] = [];
  const worker = createProcessWorker(4096);
  worker.onerror = (event) => reject(new Error(event.message));
  worker.onmessage = ({ data }) => {
    if (data.kind === 'debug') return;
    if (data.kind === 'perf-ready') { worker.postMessage(request); return; }
    messages.push(data);
    if (data.kind === 'perf-error') { worker.terminate(); reject(new Error(data.message)); }
    if (data.kind === 'perf-done' || data.kind === 'perf-inputs-result') { worker.terminate(); resolve(messages); }
  };
});
const spec: PerformanceSpec = { moveSystem: 'standard', level: 2, algorithmIds: ['level2-certified', 'level2-slice-reduction'], scrambleAlgorithmId: 'level2-certified', seeds: [1, 2], coldSeed: 3, length: 6 };
let problems: ProblemInput[] = [];
const evaluate = async (algorithmId: string, ranked = problems.slice(0, 2)) => {
  const messages = await inProcess({ kind: 'perf-evaluate', spec, algorithmId, problems: ranked, fromIndex: 0, coldProblem: problems[2]!, memoryLimitMb: null });
  const prepared = messages.find((m) => m.kind === 'perf-prepared') as { record: PreparationRecord } | undefined;
  const trials = messages.filter((m) => m.kind === 'perf-trial') as Array<{ record: TrialRecord; coldTotalMs?: number }>;
  return { messages, preparation: prepared!.record, trials };
};

test('inputs come from their own process: every ranked seed and the cold-start seed, with fingerprints', { timeout: 120_000 }, async () => {
  const [result] = await inProcess({ kind: 'perf-inputs', spec });
  assert.equal(result!.kind, 'perf-inputs-result');
  problems = (result as { problems: ProblemInput[] }).problems;
  assert.deepEqual(problems.map((p) => p.seed), [1, 2, 3]);
  assert(problems.every((p) => p.fingerprint.length > 0 && p.displaced > 0));
  assert.equal(new Set(problems.map((p) => p.fingerprint)).size, 3);
});

test('phases are announced, timed and counted; the cold interval covers preparation and the first solve', { timeout: 300_000 }, async () => {
  const { messages, preparation, trials } = await evaluate('level2-certified');
  assert.deepEqual(messages.filter((m) => m.kind === 'perf-phase-start').map((m) => [(m as { phase: string }).phase, (m as { seed?: number }).seed]),
    [['setup', undefined], ['prepare', undefined], ['cold', 3], ['prepared', 1], ['prepared', 2]]);
  assert.equal(preparation.method, 'hook');
  assert(preparation.ms! > 0);
  // The library build in prepare() runs searches, and they are counted there.
  assert.equal(preparation.search.status, 'measured');
  assert((preparation.search as { value: { searches: number } }).value.searches > 0);
  const cold = trials.find((t) => t.record.kind === 'cold')!;
  assert.equal(cold.record.status, 'solved');
  assert(cold.coldTotalMs! >= preparation.ms! + cold.record.solveMs!);
  for (const { record } of trials) {
    assert.equal(record.status, 'solved');
    assert.equal(record.search.status, 'measured');
    assert.equal(record.memoryAfter.status, 'measured');
    assert.equal((record.memoryAfter as { value: { kind: string; scope: string } }).value.kind, 'high-water');
  }
  // prepare() builds every table a solve uses: prepared solves run no further search.
  for (const { record } of trials.filter((t) => t.record.kind === 'prepared')) {
    assert.equal((record.search as { value: { searches: number } }).value.searches, 0);
  }
  assert.equal(messages.at(-1)!.kind, 'perf-done');
});

test('a solver with uncounted search paths reports its search effort as not reported, never as zero', { timeout: 300_000 }, async () => {
  const { preparation, trials } = await evaluate('level2-slice-reduction');
  assert.equal(preparation.search.status, 'unavailable');
  assert(trials.every(({ record }) => record.search.status === 'unavailable' && record.status === 'solved'));
});

test('separate processes do not share caches: a second one prepares from scratch', { timeout: 300_000 }, async () => {
  const first = await evaluate('level2-certified');
  const second = await evaluate('level2-certified');
  const searches = (p: PreparationRecord) => (p.search as { value: { searches: number; statesExamined: number } }).value;
  // Same preparation work in both fresh processes (a shared cache would make the second one zero).
  assert.deepEqual(searches(second.preparation), searches(first.preparation));
  assert(searches(second.preparation).searches > 0);
});

test('a decoded input that differs from the scrambled state aborts the evaluation', { timeout: 120_000 }, async () => {
  const tampered = problems.slice(0, 2).map((p, i) => (i === 1 ? { ...p, fingerprint: 'wrong' } : p));
  await assert.rejects(evaluate('level2-certified', tampered), /differs from the scrambled state/);
});

test('end to end with one process per solver: measured memory, separate goal groups, re-ranking without re-measuring', { timeout: 600_000 }, async () => {
  const e2eSpec: PerformanceSpec = { ...spec, algorithmIds: ['level2-certified', 'level2-rotation-target'], seeds: [1], coldSeed: 2 };
  const report = await runPerformanceComparison(e2eSpec, { timeLimitMs: 120_000, memoryLimitMb: null },
    { runtime: 'node', userAgent: 'test', hardwareConcurrency: 1, crossOriginIsolated: false, memoryLimitEnforcement: 'checked-after-phase' },
    () => createProcessWorker(4096)).done;
  assert.equal(report.cancelled, false);
  assert.match(report.environment.memoryApi, /maxRSS/);
  for (const evaluation of report.evaluations) {
    assert.equal(evaluation.coldTotalMs.status, 'measured');
    assert.equal(evaluation.memoryPeak.status, 'measured');
    assert(evaluation.trials.every((t) => t.status === 'solved'));
  }
  const groups = rankSolvers(report, { secondsPerMove: 0.001, amortizeOver: 1 });
  assert.deepEqual(groups.map((g) => [g.goal, g.standings.map((s) => s.algorithmId)]), [['exact', ['level2-certified']], ['any-orientation', ['level2-rotation-target']]]);
  // Changing the settings only re-ranks the same report.
  const amortized = rankSolvers(report, { secondsPerMove: 0, amortizeOver: 1000 });
  assert(amortized[0]!.standings[0]!.comparedCost!.totalS < groups[0]!.standings[0]!.comparedCost!.totalS);
});
