import type { SearchCounters } from '@menger/solver-core';
import { formatMs } from './TradeoffChart';
import type { CostBreakdown, GoalGroup, Standing } from '../performance/ranking';
import type { Measurement, MemorySample, SolverEvaluation, TrialRecord, TrialStatus } from '../performance/protocol';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat('en-US');

export const formatSeconds = (s: number): string => (s < 1 ? formatMs(s * 1000) : s < 600 ? `${Number(s.toPrecision(3))} s` : `${Number((s / 60).toPrecision(3))} min`);

const median = (values: number[]): number | undefined => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const statusLabel: Record<TrialStatus, string> = {
  solved: 'solved', failed: 'failed', timeout: 'timeout', 'memory-limit': 'memory limit', crashed: 'crashed', 'not-run': 'not run',
};

const formatMemory = (m: Measurement<MemorySample>): string =>
  m.status === 'measured'
    ? `${compact.format(m.value.bytes / 2 ** 20)} MB${m.value.scope === 'js-heap' ? ' (JS heap only)' : m.value.scope === 'process' ? ` (process${m.value.kind === 'high-water' ? ' peak' : ''})` : ''}`
    : m.status === 'estimated' ? `~${compact.format(m.value.bytes / 2 ** 20)} MB (estimated)` : 'not available';

const formatSearch = (m: Measurement<SearchCounters>): string =>
  m.status === 'measured'
    ? `${compact.format(m.value.searches)} searches · ${compact.format(m.value.statesExamined)} states · ${compact.format(m.value.candidateEvaluations)} candidates`
    : 'not reported';

/** Median search effort of the solved prepared trials, or "not reported". */
const searchSummary = (trials: TrialRecord[]): string => {
  const measured = trials.filter((t) => t.kind === 'prepared' && t.status === 'solved' && t.search.status === 'measured');
  if (!measured.length) return trials.some((t) => t.search.status === 'measured') ? '—' : 'not reported';
  const pick = (key: keyof SearchCounters) => median(measured.map((t) => (t.search as { value: SearchCounters }).value[key]))!;
  return `${compact.format(pick('searches'))} searches · ${compact.format(pick('statesExamined'))} states · ${compact.format(pick('candidateEvaluations'))} candidates`;
};

const breakdown = (cost: CostBreakdown | undefined) => cost
  ? <span title="preparation ÷ N + prepared solve + moves × weight">
      <span className="text-slate-100">{formatSeconds(cost.totalS)}</span>
      <span className="block text-[10px] text-slate-500">{formatSeconds(cost.preparationShareS)} + {formatSeconds(cost.solveS)} + {formatSeconds(cost.movesS)}</span>
    </span>
  : <span className="text-slate-500">—</span>;

const failureText = (s: Standing): string => {
  const parts = (Object.entries(s.failures) as Array<[TrialStatus, number]>).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${statusLabel[k]}`);
  return parts.length ? parts.join(', ') : '';
};

interface Props {
  groups: GoalGroup[];
  evaluations: SolverEvaluation[];
  provisional: boolean;
}

export default function OverallRanking({ groups, evaluations, provisional }: Props) {
  const byId = new Map(evaluations.map((e) => [e.algorithmId, e]));
  return (
    <div className="space-y-4">
      {provisional && <p className="text-xs text-amber-300">Provisional: problems not yet measured count as not run until the comparison finishes.</p>}
      {groups.map((group) => (
        <div key={group.goal} className="overflow-x-auto">
          {groups.length > 1 && (
            <p className="mb-1 text-xs font-semibold text-slate-300">
              {group.goal === 'exact' ? 'Goal: every cell home, identity orientation' : 'Goal: any of the 24 whole-cube orientations of the solved state'} (ranked separately)
            </p>
          )}
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="pb-1 pr-2 font-medium">Rank</th>
                <th className="pb-1 pr-2 font-medium">Solver</th>
                <th className="pb-1 pr-2 font-medium">Success</th>
                <th className="pb-1 pr-2 font-medium" title="Mean over the problems used for ranking: preparation ÷ N + prepared solve + moves × weight">Cost / problem</th>
                <th className="pb-1 pr-2 font-medium" title="Measured as one interval: preparation start to the end of the first solve, on the unranked cold-start seed">Cold first total</th>
                <th className="pb-1 pr-2 font-medium">Preparation</th>
                <th className="pb-1 pr-2 font-medium">Prepared solve (median)</th>
                <th className="pb-1 pr-2 font-medium">Moves (median)</th>
                <th className="pb-1 pr-2 font-medium">Search per solve (median)</th>
                <th className="pb-1 font-medium">Memory peak</th>
              </tr>
            </thead>
            <tbody className="font-mono text-slate-300">
              {group.standings.map((s) => {
                const e = byId.get(s.algorithmId)!;
                const solved = e.trials.filter((t) => t.kind === 'prepared' && t.status === 'solved');
                const solveMedian = median(solved.map((t) => t.solveMs!));
                const movesMedian = median(solved.map((t) => t.moveCount!));
                return (
                  <tr key={s.algorithmId} className="border-t border-slate-800 align-top">
                    <td className="py-1 pr-2">{s.rank}{s.relation === 'tie' ? ' (tie)' : s.relation === 'incomparable' ? ' (incomparable)' : ''}</td>
                    <td className="py-1 pr-2">{s.algorithmId}</td>
                    <td className="py-1 pr-2">
                      {s.solved}/{s.problems} ({Math.round(s.successRate * 100)}%)
                      {failureText(s) && <span className="block text-[10px] text-rose-300">{failureText(s)}</span>}
                    </td>
                    <td className="py-1 pr-2">{breakdown(s.comparedCost ?? s.ownCost)}<span className="block text-[10px] text-slate-500">{s.basis}</span></td>
                    <td className="py-1 pr-2">{e.coldTotalMs.status === 'measured' ? formatMs(e.coldTotalMs.value) : 'not measured'}</td>
                    <td className="py-1 pr-2">
                      {e.preparation.ms !== undefined ? formatMs(e.preparation.ms) : statusLabel[e.preparation.status]}
                      <span className="block text-[10px] text-slate-500">{e.preparation.method === 'hook' ? 'prepare() hook' : 'warm-up solve (proxy)'}</span>
                    </td>
                    <td className="py-1 pr-2">{solveMedian !== undefined ? formatMs(solveMedian) : '—'}</td>
                    <td className="py-1 pr-2">{movesMedian !== undefined ? integer.format(Math.round(movesMedian)) : '—'}</td>
                    <td className="py-1 pr-2">{searchSummary(e.trials)}</td>
                    <td className="py-1">{formatMemory(e.memoryPeak)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      <div className="space-y-1">
        {evaluations.map((e) => (
          <details key={e.algorithmId} className="rounded border border-slate-800 px-2 py-1 text-xs text-slate-300">
            <summary className="cursor-pointer font-mono">{e.algorithmId} — phases and trials</summary>
            <div className="mt-2 space-y-1 font-mono text-[11px] leading-5">
              <p>Worker start (harness, not charged): {e.workerStartMs.status === 'measured' ? formatMs(e.workerStartMs.value) : 'not measured'} · setup (harness, not charged): {e.setupMs.status === 'measured' ? formatMs(e.setupMs.value) : 'not measured'}</p>
              <p>Preparation: {e.preparation.ms !== undefined ? formatMs(e.preparation.ms) : statusLabel[e.preparation.status]} — {e.preparation.scope}{e.preparation.notes ? ` ${e.preparation.notes}` : ''}</p>
              <p>Preparation search: {formatSearch(e.preparation.search)}</p>
              {e.restarts.length > 0 && <p className="text-amber-300">Restarted {e.restarts.length}×: {e.restarts.map((r) => `after seed ${r.afterSeed} (${statusLabel[r.reason]}${r.preparationMs !== undefined ? `, re-prepared in ${formatMs(r.preparationMs)}` : ''})`).join('; ')}</p>}
              {!e.inputsVerified && <p className="text-rose-300">An input did not match the scrambled state; this solver's results are invalid.</p>}
              <table className="mt-1 w-full min-w-[760px] text-left">
                <thead className="text-slate-500"><tr><th className="pr-2">Seed</th><th className="pr-2">Run</th><th className="pr-2">Status</th><th className="pr-2">Time</th><th className="pr-2">Moves</th><th className="pr-2">Search</th><th className="pr-2">Memory after</th><th>Notes</th></tr></thead>
                <tbody>
                  {e.trials.map((t, i) => (
                    <tr key={i} className="border-t border-slate-800 align-top">
                      <td className="pr-2">{t.seed}</td>
                      <td className="pr-2">{t.kind}{t.afterRestart ? ' (restarted)' : ''}</td>
                      <td className={`pr-2 ${t.status === 'solved' ? '' : 'text-rose-300'}`}>{statusLabel[t.status]}</td>
                      <td className="pr-2">{t.solveMs !== undefined ? formatMs(t.solveMs) : '—'}</td>
                      <td className="pr-2">{t.moveCount !== undefined ? integer.format(t.moveCount) : '—'}</td>
                      <td className="pr-2">{formatSearch(t.search)}</td>
                      <td className="pr-2">{formatMemory(t.memoryAfter)}</td>
                      <td className="break-words">{t.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
