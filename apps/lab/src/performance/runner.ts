import type { SolverGoal } from '@menger/solver-core';
import { hashFingerprint } from './hash';
import type {
  MeasurementEnvironment,
  MeasurementLimits,
  MemorySample,
  Measurement,
  PerformanceMessage,
  PerformancePhase,
  PerformanceReport,
  PerformanceRequest,
  PerformanceSpec,
  ProblemInput,
  SolverEvaluation,
  TrialRecord,
  TrialStatus,
} from './protocol';

/** The part of `Worker` the runner uses, so tests can supply fakes. */
export interface WorkerLike {
  postMessage(message: PerformanceRequest): void;
  terminate(): void;
  onmessage: ((event: { data: PerformanceMessage | { kind: 'debug'; event: { source: string; message: string } } }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}
export type WorkerFactory = () => WorkerLike;

export interface RunnerCallbacks {
  /** Human-readable phase line ("solver · phase · seed"). */
  onProgress?(message: string): void;
  /** Called with a fresh copy whenever a solver's record changes. */
  onEvaluation?(evaluation: SolverEvaluation): void;
  onDebug?(message: string): void;
  /**
   * The solver's declared goal, so a solver that fails before its worker
   * reports one is still ranked with the right group.
   */
  declaredGoal?(algorithmId: string): SolverGoal | undefined;
}

export interface Clock {
  now(): number;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
const defaultClock: Clock = {
  now: () => performance.now(),
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface RunningPerformance {
  /** Resolves with the report, including a cancelled or partial one. Rejects only if no inputs could be made. */
  done: Promise<PerformanceReport>;
  cancel(): void;
}

type SessionEnd =
  | { kind: 'done' }
  | { kind: 'stopped'; status: TrialStatus; phase: PerformancePhase | 'start'; seed?: number; message: string };

const crashStatus = (message: string): TrialStatus => /out of memory|allocation failed|memory/i.test(message) ? 'memory-limit' : 'crashed';
const unavailable = (reason: string): Measurement<never> => ({ status: 'unavailable', reason });

/** The highest sample of the best scope available (whole worker > process > JS heap). */
export const peakMemory = (trials: TrialRecord[]): Measurement<MemorySample> => {
  const samples = trials.flatMap((t) => (t.memoryAfter.status === 'measured' ? [t.memoryAfter.value] : []));
  if (!samples.length) return trials.find((t) => t.memoryAfter.status === 'unavailable')?.memoryAfter ?? unavailable('No trial finished.');
  const rank = { total: 0, process: 1, 'js-heap': 2 } as const;
  const best = Math.min(...samples.map((s) => rank[s.scope]));
  const scoped = samples.filter((s) => rank[s.scope] === best);
  return { status: 'measured', value: scoped.reduce((a, b) => (b.bytes > a.bytes ? b : a)) };
};

/**
 * Measures every solver of `spec` on identical inputs:
 *   1. one worker scrambles all seeds with the reference generator set and
 *      is terminated, so no solver sees the scrambler's caches or history;
 *   2. each solver then runs alone in a new worker (cold start), solvers one
 *      after another (in `spec.runOrder`) so they never compete for CPU;
 *   3. every phase is bounded by `limits.timeLimitMs`: on expiry the worker is
 *      terminated, the trial recorded as a timeout, and the solver's remaining
 *      problems continue in a newly prepared worker (recorded as a restart).
 */
export const runPerformanceComparison = (
  spec: PerformanceSpec,
  limits: MeasurementLimits,
  environment: Omit<MeasurementEnvironment, 'memoryApi'>,
  createWorker: WorkerFactory,
  callbacks: RunnerCallbacks = {},
  clock: Clock = defaultClock,
): RunningPerformance => {
  let cancelled = false;
  let active: { worker: WorkerLike; stop: (end: SessionEnd) => void } | null = null;
  const startedAt = new Date().toISOString();

  const forward = (data: { kind: string; event?: { source: string; message: string } }): boolean => {
    if (data.kind !== 'debug' || !data.event) return false;
    callbacks.onDebug?.(`[${data.event.source}] ${data.event.message}`);
    return true;
  };

  /** Starts a worker and resolves once its module has loaded (or it failed, or the run was cancelled). */
  const startWorker = (label: string): Promise<{ worker: WorkerLike; startMs: number } | SessionEnd> => new Promise((resolve) => {
    const started = clock.now();
    const worker = createWorker();
    const stop = (end: SessionEnd) => { clock.clearTimeout(timer); worker.terminate(); active = null; resolve(end); };
    const timer = clock.setTimeout(() => stop({ kind: 'stopped', status: 'timeout', phase: 'start', message: `${label}: worker did not start within the time limit.` }), limits.timeLimitMs);
    active = { worker, stop };
    worker.onerror = (event) => { const message = event.message || 'Worker crashed while loading.'; stop({ kind: 'stopped', status: crashStatus(message), phase: 'start', message }); };
    worker.onmessage = (event) => {
      if (forward(event.data)) return;
      if (event.data.kind !== 'perf-ready') return;
      clock.clearTimeout(timer);
      active = null;
      resolve({ worker, startMs: clock.now() - started });
    };
  });

  const makeInputs = async (): Promise<{ problems: ProblemInput[]; scrambleMs: number; memoryApi: string }> => {
    callbacks.onProgress?.(`Scrambling ${spec.seeds.length} ranked input(s) and 1 cold-start input with the ${spec.scrambleAlgorithmId} generator set`);
    const started = await startWorker('Scrambler');
    if (cancelled) { if ('worker' in started) started.worker.terminate(); throw new Error('Comparison cancelled.'); }
    if (!('worker' in started)) throw new Error(started.kind === 'stopped' ? started.message : 'Scrambler failed.');
    const { worker } = started;
    return new Promise((resolve, reject) => {
      const timer = clock.setTimeout(() => { worker.terminate(); reject(new Error('Input generation exceeded the time limit.')); }, limits.timeLimitMs);
      const finish = (action: () => void) => { clock.clearTimeout(timer); worker.terminate(); active = null; action(); };
      active = { worker, stop: () => finish(() => reject(new Error('Comparison cancelled.'))) };
      worker.onerror = (event) => finish(() => reject(new Error(event.message || 'Scrambler crashed.')));
      worker.onmessage = (event) => {
        const data = event.data;
        if (forward(data)) return;
        if (data.kind === 'perf-inputs-result') finish(() => resolve(data));
        else if (data.kind === 'perf-error') finish(() => reject(new Error(data.message)));
      };
      worker.postMessage({ kind: 'perf-inputs', spec });
    });
  };

  const evaluate = async (algorithmId: string, problems: ProblemInput[], coldProblem: ProblemInput): Promise<SolverEvaluation> => {
    const evaluation: SolverEvaluation = {
      algorithmId, goal: callbacks.declaredGoal?.(algorithmId) ?? 'exact',
      workerStartMs: unavailable('Not started.'), setupMs: unavailable('Not started.'),
      preparation: { status: 'not-run', method: 'hook', scope: '', search: unavailable('Not run.'), notes: '' },
      coldTotalMs: unavailable('No cold solve finished.'), trials: [], memoryPeak: unavailable('No trial finished.'), restarts: [], inputsVerified: true,
    };
    const publish = () => { evaluation.memoryPeak = peakMemory(evaluation.trials); callbacks.onEvaluation?.(structuredClone(evaluation)); };
    const notRun = (from: number, cold: boolean, reason: string) => {
      if (cold) evaluation.trials.push({ seed: coldProblem.seed, kind: 'cold', status: 'not-run', notes: reason, search: unavailable(reason), memoryAfter: unavailable(reason), afterRestart: false });
      for (const problem of problems.slice(from)) evaluation.trials.push({ seed: problem.seed, kind: 'prepared', status: 'not-run', notes: reason, search: unavailable(reason), memoryAfter: unavailable(reason), afterRestart: from > 0 });
    };
    let fromIndex = 0; let runCold = true; let first = true;
    while (true) {
      if (cancelled) { notRun(fromIndex, runCold, 'Cancelled.'); break; }
      callbacks.onProgress?.(`${algorithmId} · starting a ${first ? 'fresh' : 'restarted'} worker`);
      const started = await startWorker(algorithmId);
      let end: SessionEnd;
      if (cancelled) { if ('worker' in started) started.worker.terminate(); notRun(fromIndex, runCold, 'Cancelled.'); break; }
      if (!('worker' in started)) end = started;
      else {
        if (first) evaluation.workerStartMs = { status: 'measured', value: started.startMs };
        const { worker } = started;
        end = await new Promise<SessionEnd>((resolve) => {
          let timer: unknown = null;
          let current: { phase: PerformancePhase; seed?: number } = { phase: 'setup' };
          const stop = (result: SessionEnd) => { if (timer !== null) clock.clearTimeout(timer); worker.terminate(); active = null; resolve(result); };
          active = { worker, stop };
          const arm = () => {
            if (timer !== null) clock.clearTimeout(timer);
            timer = clock.setTimeout(() => stop({ kind: 'stopped', status: 'timeout', phase: current.phase, seed: current.seed, message: `Exceeded the ${Math.round(limits.timeLimitMs / 1000)} s limit.` }), limits.timeLimitMs);
          };
          worker.onerror = (event) => { const message = event.message || 'Worker crashed.'; stop({ kind: 'stopped', status: crashStatus(message), phase: current.phase, seed: current.seed, message }); };
          worker.onmessage = (event) => {
            const data = event.data;
            if (forward(data)) return;
            switch (data.kind) {
              case 'perf-phase-start':
                current = { phase: data.phase, seed: data.seed }; arm();
                callbacks.onProgress?.(`${algorithmId} · ${data.phase}${data.seed !== undefined ? ` · seed ${data.seed}` : ''}`);
                break;
              case 'perf-setup':
                evaluation.goal = data.goal;
                if (first) evaluation.setupMs = { status: 'measured', value: data.ms };
                break;
              case 'perf-prepared':
                if (first) evaluation.preparation = data.record;
                else evaluation.restarts.at(-1)!.preparationMs = data.record.ms;
                publish(); break;
              case 'perf-trial':
                if (timer !== null) { clock.clearTimeout(timer); timer = null; }
                evaluation.trials.push(data.record);
                if (data.coldTotalMs !== undefined) { evaluation.coldTotalMs = { status: 'measured', value: data.coldTotalMs }; runCold = false; }
                if (data.record.kind === 'prepared') fromIndex = problems.findIndex((p) => p.seed === data.record.seed) + 1;
                publish(); break;
              case 'perf-done': stop({ kind: 'done' }); break;
              case 'perf-error':
                if (/differs from the scrambled state/.test(data.message)) evaluation.inputsVerified = false;
                stop({ kind: 'stopped', status: 'crashed', phase: current.phase, seed: current.seed, message: data.message }); break;
              default: break;
            }
          };
          worker.postMessage({ kind: 'perf-evaluate', spec, algorithmId, problems, fromIndex, coldProblem: runCold ? coldProblem : null, memoryLimitMb: limits.memoryLimitMb });
        });
      }
      if (end.kind === 'done') break;
      if (cancelled) { notRun(fromIndex, runCold, 'Cancelled.'); break; }
      const reason = `${end.status}: ${end.message}`;
      if (end.phase === 'start' || end.phase === 'setup' || end.phase === 'prepare') {
        // Preparation would fail again in a new worker: the remaining trials are not run.
        if (first) evaluation.preparation = { ...evaluation.preparation, status: end.status, notes: reason };
        notRun(fromIndex, runCold, `Preparation ${reason}`);
        break;
      }
      const seed = end.seed ?? (end.phase === 'cold' ? coldProblem.seed : problems[fromIndex]?.seed ?? 0);
      evaluation.trials.push({ seed, kind: end.phase === 'cold' ? 'cold' : 'prepared', status: end.status, notes: end.message,
        search: unavailable('The worker was stopped.'), memoryAfter: unavailable('The worker was stopped.'), afterRestart: !first });
      if (end.phase === 'cold') runCold = false;
      else fromIndex = problems.findIndex((p) => p.seed === seed) + 1;
      publish();
      if (fromIndex >= problems.length && !runCold) break;
      evaluation.restarts.push({ afterSeed: seed, reason: end.status });
      first = false;
    }
    publish();
    return evaluation;
  };

  const order = spec.runOrder ?? spec.algorithmIds;
  const done = (async (): Promise<PerformanceReport> => {
    if (order.length !== spec.algorithmIds.length || !spec.algorithmIds.every((id) => order.includes(id))) {
      throw new Error('runOrder must be a permutation of algorithmIds.');
    }
    if (spec.seeds.includes(spec.coldSeed)) throw new Error('The cold-start seed must not be a ranked seed.');
    const inputs = await makeInputs();
    const ranked = spec.seeds.map((seed) => inputs.problems.find((p) => p.seed === seed));
    const cold = inputs.problems.find((p) => p.seed === spec.coldSeed);
    if (!cold || ranked.some((p) => !p)) throw new Error('The scrambler did not return every requested input.');
    const evaluations: SolverEvaluation[] = [];
    for (const algorithmId of order) {
      if (cancelled) break;
      evaluations.push(await evaluate(algorithmId, ranked as ProblemInput[], cold));
    }
    // Listed order for display; the measured order is kept in solverOrder.
    evaluations.sort((a, b) => spec.algorithmIds.indexOf(a.algorithmId) - spec.algorithmIds.indexOf(b.algorithmId));
    return {
      version: 1, spec, limits, environment: { ...environment, memoryApi: inputs.memoryApi },
      inputs: inputs.problems.map(({ seed, fingerprint, displaced }) => ({ seed, fingerprintHash: hashFingerprint(fingerprint), displaced, ranked: seed !== spec.coldSeed })),
      scrambleMs: inputs.scrambleMs, solverOrder: order, evaluations,
      startedAt, finishedAt: new Date().toISOString(), cancelled,
    };
  })();

  return {
    done,
    cancel: () => {
      cancelled = true;
      active?.stop({ kind: 'stopped', status: 'not-run', phase: 'start', message: 'Cancelled.' });
    },
  };
};
