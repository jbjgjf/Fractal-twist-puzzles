import { useEffect, useMemo, useRef, useState } from 'react';
import { isMoveSystemAvailable, moveSystems, type MoveSystem } from '@menger/engine';
import { getAlgorithm, listAlgorithms } from '@menger/solver-core';
import TradeoffChart from './components/TradeoffChart';
import OverallRanking from './components/OverallRanking';
import { createSolverWorker } from './runSolverWorker';
import { buttonClass, isCompleteFor, moveSystemLabels, numberInputClass, referenceAlgorithmFor } from './solverCatalog';
import type { CompareRun } from './solverWorkerProtocol';
import type { PerformanceReport, PerformanceSpec, SolverEvaluation } from './performance/protocol';
import { rankSolvers, type CostSettings } from './performance/ranking';
import { runPerformanceComparison, type RunningPerformance } from './performance/runner';
import { useIsDesktop } from './useIsDesktop';

const algorithms = listAlgorithms();
const levelsFor = (system: MoveSystem): number[] =>
  [...new Set(algorithms.flatMap((algorithm) => algorithm.levelsSupported))]
    .filter((level) => isMoveSystemAvailable(system, level)
      && algorithms.some((algorithm) => isCompleteFor(algorithm, system, level)))
    .sort((a, b) => a - b);

/** Per-phase time limit defaults (seconds): Level 4-5 solves take minutes. */
const defaultTimeLimitS: Record<number, number> = { 1: 60, 2: 120, 3: 900, 4: 1800, 5: 1800 };
const storageKey = (system: MoveSystem, level: number) => `menger.lab.performance.v1:${system}:${level}`;
const loadStored = (system: MoveSystem, level: number): PerformanceReport | null => {
  try {
    const text = localStorage.getItem(storageKey(system, level));
    return text ? JSON.parse(text) as PerformanceReport : null;
  } catch { return null; }
};
const store = (report: PerformanceReport): void => {
  try {
    // Typed-array inputs are not part of the report, so it stays small.
    localStorage.setItem(storageKey(report.spec.moveSystem, report.spec.level), JSON.stringify(report));
  } catch { /* storage full or blocked: the report stays in memory only */ }
};

/**
 * Prepared solves only: the chart compares per-problem work in the prepared
 * state. Unsolved trials (failures, timeouts, stops) are kept so the chart's
 * table counts them; only solved trials are plotted.
 */
const chartRuns = (evaluations: SolverEvaluation[]): CompareRun[] => evaluations.flatMap((e) => e.trials
  .filter((t) => t.kind === 'prepared')
  .map((t) => ({ algorithmId: e.algorithmId, seed: t.seed, wallMs: t.solveMs ?? 0, moveCount: t.moveCount ?? 0, success: t.status === 'solved', notes: t.status === 'solved' ? t.notes : `${t.status}: ${t.notes}` })));

export default function ComparePage() {
  const params = new URLSearchParams(window.location.search);
  const [moveSystem, setMoveSystem] = useState<MoveSystem>(params.get('system') === 'standard' ? 'standard' : 'inner-square');
  const initialLevel = Number(params.get('level')) || 2;
  const [level, setLevel] = useState(initialLevel);
  // Level 5 starts with the same safe defaults as selecting it below.
  const [scrambleLength, setScrambleLength] = useState(() => {
    const length = Number(params.get('length') ?? '20');
    const valid = Number.isSafeInteger(length) && length >= 0 ? length : 20;
    return initialLevel === 5 ? Math.min(valid, 3) : valid;
  });
  const [seedCount, setSeedCount] = useState(initialLevel === 5 ? 1 : 5);
  const [order, setOrder] = useState<'listed' | 'reversed' | 'shuffled'>('listed');
  const [secondsPerMove, setSecondsPerMove] = useState(0.001);
  const [amortizeOver, setAmortizeOver] = useState(1);
  const [timeLimitS, setTimeLimitS] = useState(() => defaultTimeLimitS[initialLevel] ?? 120);
  const [memoryLimitMb, setMemoryLimitMb] = useState<number | null>(null);
  const [report, setReport] = useState<PerformanceReport | null>(null);
  const [live, setLive] = useState<{ spec: PerformanceSpec; evaluations: SolverEvaluation[] } | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [debugLine, setDebugLine] = useState<string | null>(null);
  const runningRef = useRef<RunningPerformance | null>(null);
  const isDesktop = useIsDesktop();
  const levels = levelsFor(moveSystem);
  const effectiveLevel = levels.includes(level) ? level : levels[0]!;
  const blockedOnThisDevice = effectiveLevel >= 3 && !isDesktop;
  const visibleAlgorithms = algorithms.filter((algorithm) => isCompleteFor(algorithm, moveSystem, effectiveLevel));
  const visibleAlgorithmIds = visibleAlgorithms.map((algorithm) => algorithm.id);

  useEffect(() => () => runningRef.current?.cancel(), []);
  // The last finished report of this system and level, if one was saved.
  useEffect(() => { if (!isRunning) { setReport(loadStored(moveSystem, effectiveLevel)); setLive(null); } }, [moveSystem, effectiveLevel]); // eslint-disable-line react-hooks/exhaustive-deps

  const settings: CostSettings | null = Number.isInteger(amortizeOver) && amortizeOver >= 1 && secondsPerMove >= 0 ? { secondsPerMove, amortizeOver } : null;
  const shown = useMemo(() => live
    ? { spec: live.spec, evaluations: live.evaluations, provisional: true }
    : report ? { spec: report.spec, evaluations: report.evaluations, provisional: report.cancelled } : null, [live, report]);
  // Re-ranks stored measurements whenever the weight or N changes: no re-measurement.
  const groups = useMemo(() => {
    if (!shown || !settings) return [];
    const pseudo = { ...(report ?? {}), spec: shown.spec, evaluations: shown.evaluations } as PerformanceReport;
    return rankSolvers(pseudo, settings);
  }, [shown, settings?.secondsPerMove, settings?.amortizeOver]); // eslint-disable-line react-hooks/exhaustive-deps

  const runComparison = async () => {
    if (blockedOnThisDevice || visibleAlgorithmIds.length === 0) return;
    const spec: PerformanceSpec = {
      moveSystem, level: effectiveLevel, algorithmIds: visibleAlgorithmIds,
      scrambleAlgorithmId: referenceAlgorithmFor(moveSystem, effectiveLevel),
      seeds: Array.from({ length: Math.max(1, seedCount) }, (_, index) => index + 1),
      coldSeed: Math.max(1, seedCount) + 1,
      length: scrambleLength,
      runOrder: order === 'listed' ? visibleAlgorithmIds
        : order === 'reversed' ? [...visibleAlgorithmIds].reverse()
        : visibleAlgorithmIds.map((id) => ({ id, key: Math.random() })).sort((a, b) => a.key - b.key).map(({ id }) => id),
    };
    setError(null); setReport(null); setProgress(null); setDebugLine(null);
    setLive({ spec, evaluations: [] });
    setIsRunning(true);
    const running = runPerformanceComparison(
      spec,
      { timeLimitMs: Math.max(1, timeLimitS) * 1000, memoryLimitMb },
      { runtime: 'browser', userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency ?? null, crossOriginIsolated: window.crossOriginIsolated === true, memoryLimitEnforcement: 'checked-after-phase' },
      createSolverWorker,
      {
        onProgress: setProgress,
        onDebug: setDebugLine,
        declaredGoal: (id) => getAlgorithm(id)?.goal,
        onEvaluation: (evaluation) => setLive((previous) => previous && {
          ...previous,
          evaluations: [...previous.evaluations.filter((e) => e.algorithmId !== evaluation.algorithmId), evaluation]
            .sort((a, b) => spec.algorithmIds.indexOf(a.algorithmId) - spec.algorithmIds.indexOf(b.algorithmId)),
        }),
      },
    );
    runningRef.current = running;
    try {
      const finished = await running.done;
      setReport(finished);
      store(finished);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comparison failed.';
      if (message !== 'Comparison cancelled.') setError(message);
    } finally {
      runningRef.current = null;
      setLive(null);
      setIsRunning(false);
    }
  };

  const downloadReport = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `menger-performance-${report.spec.moveSystem}-L${report.spec.level}-${report.finishedAt.replace(/[:.]/g, '-')}.json`;
    link.click(); URL.revokeObjectURL(url);
  };

  const evaluations = shown?.evaluations ?? [];
  const runs = chartRuns(evaluations);
  const shownSpec = shown?.spec;

  return (
    <main className="min-h-full bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-7xl space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-300">Menger Cube · Algorithm Lab</p>
            <h1 className="mt-1 text-2xl font-bold">Moves vs. compute</h1>
            <p className="mt-1 text-sm leading-6 text-slate-400">Compare solution length, computation time and an overall cost on shared scrambles.</p>
          </div>
          <a className={buttonClass} href="/lab/">Back to Algorithm Lab</a>
        </header>
        <section aria-label="Comparison settings" className="grid grid-cols-1 gap-3 rounded-lg border border-slate-700 bg-slate-900/60 p-3 sm:grid-cols-5">
          <label className="text-xs text-slate-400">
            Move system
            <select className={numberInputClass} value={moveSystem} disabled={isRunning}
              onChange={(event) => setMoveSystem(event.target.value as MoveSystem)}>
              {moveSystems.map((system) => <option key={system} value={system}>{moveSystemLabels[system]}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Level
            <select className={numberInputClass} value={effectiveLevel} disabled={isRunning}
              onChange={(event) => {
                const next = Number(event.target.value);
                setLevel(next);
                setTimeLimitS(defaultTimeLimitS[next] ?? 120);
                // A 20-move Level 5 scramble displaces ~150k cells and needs millions of moves per solve.
                if (next === 5) { setScrambleLength((length) => Math.min(length, 3)); setSeedCount(1); }
              }}>
              {levels.map((candidate) => <option key={candidate} value={candidate}>{candidate}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Scramble length
            <input className={numberInputClass} type="number" min={0} value={scrambleLength} disabled={isRunning}
              onChange={(event) => setScrambleLength(Math.max(0, Math.trunc(Number(event.target.value))))} />
          </label>
          <label className="text-xs text-slate-400">
            Seeds (problems)
            <input className={numberInputClass} type="number" min={1} value={seedCount} disabled={isRunning}
              onChange={(event) => setSeedCount(Math.max(1, Math.trunc(Number(event.target.value))))} />
          </label>
          <label className="text-xs text-slate-400">
            Solver order
            <select className={numberInputClass} value={order} disabled={isRunning}
              onChange={(event) => setOrder(event.target.value as typeof order)}>
              <option value="listed">Listed</option>
              <option value="reversed">Reversed</option>
              <option value="shuffled">Shuffled (recorded)</option>
            </select>
          </label>
        </section>

        <section aria-label="Overall cost settings" className="rounded-lg border border-slate-700 bg-slate-900/60 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="text-xs text-slate-400">
              Weight per move (seconds per move)
              <input className={numberInputClass} type="number" min={0} step={0.0001} value={secondsPerMove}
                onChange={(event) => setSecondsPerMove(Math.max(0, Number(event.target.value)))} />
            </label>
            <label className="text-xs text-slate-400">
              Amortize preparation over N problems
              <input className={numberInputClass} type="number" min={1} step={1} value={amortizeOver}
                onChange={(event) => setAmortizeOver(Math.max(1, Math.trunc(Number(event.target.value))))} />
            </label>
            <label className="text-xs text-slate-400">
              Time limit per phase (seconds)
              <input className={numberInputClass} type="number" min={1} value={timeLimitS} disabled={isRunning}
                onChange={(event) => setTimeLimitS(Math.max(1, Math.trunc(Number(event.target.value))))} />
            </label>
            <label className="text-xs text-slate-400">
              Memory limit (MB, optional)
              <input className={numberInputClass} type="number" min={1} placeholder="none" value={memoryLimitMb ?? ''} disabled={isRunning}
                onChange={(event) => setMemoryLimitMb(event.target.value === '' ? null : Math.max(1, Math.trunc(Number(event.target.value))))} />
            </label>
          </div>
          <div className="mt-2 space-y-1 text-xs leading-5 text-slate-400">
            <p>
              <span className="text-slate-300">Cost per problem (seconds)</span> = preparation ÷ N + prepared solve time + moves × weight.
              The weight prices one move of the solution in seconds (for example the time to execute a turn); 0 ranks by computation only.
              The weight and N re-rank the stored measurements immediately. The time and memory limits apply to the next run.
            </p>
            <p>
              <span className="text-slate-300">Ranking:</span> higher success rate first; solvers with the same success rate are compared by mean cost over the
              problems they all solved; equal costs tie; solvers of one success rate that share no solved problem are incomparable. Failures, timeouts,
              memory-limit stops, crashes and problems never run all count against the success rate. Solvers that accept any whole-cube orientation are ranked separately.
            </p>
            <p>
              <span className="text-slate-300">Measurement:</span> each solver runs alone in a new worker. <em>Preparation</em> is its <code>prepare()</code> hook
              (or, as a labelled proxy, one solve of the solved cube); the <em>cold first total</em> is one interval from preparation start to the end of the first
              solve, on an extra unranked seed (seeds + 1) so that no ranked problem is a re-solve; <em>prepared</em> solves then solve every ranked problem once in that worker.
              Solvers run one at a time in the chosen order (kept in the report), so they never share a cache or compete for the CPU; reversing or shuffling the order shows whether it matters. Worker start-up and model setup are harness time and not charged.
              Search counts and memory are shown separately and never added to the cost; a solver whose searches are not all counted shows “not reported”, not 0.
            </p>
            <p>
              <span className="text-slate-300">Limits:</span> a phase over the time limit is stopped by terminating its worker and recorded as a timeout; remaining
              problems continue in a newly prepared worker. Browsers cannot cap a worker’s memory, so the memory limit is not enforced: a trial is marked only when
              an available memory reading already exceeds it, and with no memory API (the usual case without cross-origin isolation) nothing is checked.
            </p>
          </div>
        </section>

        {blockedOnThisDevice && <p className="text-sm text-slate-400">Level 3 and higher comparisons run on desktop devices.</p>}
        {error && <p role="alert" className="rounded border border-rose-500/60 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">{error}</p>}
        <section className="rounded-lg border border-slate-700 bg-slate-900/60 p-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="max-w-3xl">
              <h2 className="text-sm font-semibold text-slate-100">Comparison results</h2>
              <p className="mt-1 text-xs leading-5 text-slate-400">
                Every complete solver for this level and move system solves the same seeded scrambles. In the chart, a solver is on the Pareto front when no other
                solver is at least as fast and as short, and strictly better in one of the two; times are prepared solve times in the solver’s own worker.
              </p>
              {effectiveLevel === 2 && (
                <p className="mt-1 text-xs leading-5 text-slate-400">
                  The two rotation solvers accept any of the 24 completed orientations, so they solve a different problem and are ranked in their own group.
                </p>
              )}
            </div>
            <div className="flex items-end gap-2">
              {report && !isRunning && <button className={buttonClass} onClick={downloadReport}>Download report (JSON)</button>}
              {isRunning ? (
                <button className={buttonClass} onClick={() => runningRef.current?.cancel()}>Stop</button>
              ) : (
                <button
                  className={`${buttonClass} border-cyan-500/60 bg-cyan-900/40 hover:bg-cyan-800/50`}
                  onClick={() => void runComparison()}
                  disabled={blockedOnThisDevice || visibleAlgorithms.length === 0}
                >
                  Compare {visibleAlgorithms.length} solver{visibleAlgorithms.length === 1 ? '' : 's'}
                </button>
              )}
            </div>
          </div>
          <p role="status" className="mt-2 break-words font-mono text-[11px] leading-5 text-slate-400">
            {shownSpec
              ? `Level ${shownSpec.level} · ${shownSpec.moveSystem} · scramble length ${shownSpec.length} · seeds 1–${shownSpec.seeds.length} · scrambles from the ${shownSpec.scrambleAlgorithmId} generator set · ${evaluations.length}/${shownSpec.algorithmIds.length} solvers${isRunning ? ' · running' : report?.cancelled ? ' · stopped early' : ''}${report && !isRunning ? ` · measured ${new Date(report.finishedAt).toLocaleString()} with a ${Math.round(report.limits.timeLimitMs / 1000)} s phase limit` : ''}`
              : `Will compare ${visibleAlgorithmIds.join(', ') || 'no solver'} on Level ${effectiveLevel}, scramble length ${scrambleLength}.`}
            {effectiveLevel === 4 && ' Level 4 solves take minutes each; start with one or two seeds.'}
            {effectiveLevel === 5 && ' Level 5 (3.2M cells): each solver first builds its move group, signature basis and certified tools, solves one extra cold-start problem, then every ranked problem; each solve takes minutes. Start with one seed and a short scramble.'}
            {visibleAlgorithms.length === 1 && ' Only one complete solver exists here, so the plot has a single series.'}
          </p>
          {isRunning && progress && <p className="mt-1 truncate font-mono text-[11px] leading-5 text-cyan-300" data-testid="compare-progress">{progress}</p>}
          {isRunning && debugLine && <p className="truncate font-mono text-[11px] leading-5 text-slate-500" data-testid="compare-debug">{debugLine}</p>}
          <div className="mt-3">
            <TradeoffChart
              algorithmIds={shownSpec?.algorithmIds ?? visibleAlgorithmIds}
              runs={runs}
              seedCount={shownSpec?.seeds.length ?? seedCount}
            />
          </div>
        </section>

        <section aria-label="Overall ranking" className="rounded-lg border border-slate-700 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold text-slate-100">Overall ranking</h2>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            Depends on the weight per move ({secondsPerMove} s/move) and on N ({amortizeOver}). Times are on this device; memory is{' '}
            {report ? `read with ${report.environment.memoryApi === 'none' ? 'no available API' : report.environment.memoryApi}` : 'read with the best API the worker has'}.
          </p>
          <div className="mt-3">
            {!settings
              ? <p className="text-xs text-rose-300">The weight must be zero or positive and N a positive integer.</p>
              : evaluations.length
                ? <OverallRanking groups={groups} evaluations={evaluations} provisional={shown?.provisional ?? false} />
                : <p className="text-xs text-slate-500">Run a comparison to rank the solvers.</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
