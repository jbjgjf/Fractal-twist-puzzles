import { loadMoveSystemData, type MengerPuzzleState } from '@menger/engine';
import {
  createMengerPuzzleModel,
  createSeededRng,
  getAlgorithm,
  prepareLevel5,
  readSearchCounters,
  scrambleState,
  searchCountersSince,
  type GeoPuzzleState,
  type PuzzleModel,
  type SearchCounters,
  type SolverAlgorithm,
  type SolverMove,
} from '@menger/solver-core';
import { decodeInput, displacedCells, encodeInput } from './inputs';
import type {
  Measurement,
  MemorySample,
  PerformanceMessage,
  PerformanceRequest,
  PerformanceSpec,
  ProblemInput,
  TrialRecord,
  TrialStatus,
} from './protocol';

type State = MengerPuzzleState | GeoPuzzleState;
type Model = PuzzleModel<State, SolverMove>;

/** Level 5 inner-square runs on the compact typed-array model (see solverWorker.ts). */
const isCompact = (spec: Pick<PerformanceSpec, 'moveSystem' | 'level'>): boolean => spec.moveSystem === 'inner-square' && spec.level === 5;

export const supportedAlgorithm = (algorithmId: string, spec: Pick<PerformanceSpec, 'moveSystem'>): SolverAlgorithm<State, SolverMove> => {
  const algorithm = getAlgorithm(algorithmId);
  if (!algorithm) throw new Error(`Unknown solver algorithm: ${algorithmId}`);
  if (!(algorithm.moveSystemsSupported ?? ['standard']).includes(spec.moveSystem)) {
    throw new Error(`${algorithmId} does not support the selected move system.`);
  }
  return algorithm as SolverAlgorithm<State, SolverMove>;
};

interface MemoryApis {
  crossOriginIsolated?: boolean;
  performance: Performance & { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>; memory?: { usedJSHeapSize: number } };
  process?: { resourceUsage?: () => { maxRSS: number } };
}
const apis = (): MemoryApis => globalThis as unknown as MemoryApis;

/** The memory API this realm offers, best first. */
export const memoryApiName = (): string => {
  const g = apis();
  if (g.crossOriginIsolated && typeof g.performance.measureUserAgentSpecificMemory === 'function') return 'performance.measureUserAgentSpecificMemory (whole worker)';
  if (typeof g.process?.resourceUsage === 'function') return 'process.resourceUsage().maxRSS (Node process peak resident memory)';
  if (g.performance.memory?.usedJSHeapSize) return 'performance.memory (JS heap only, excludes typed-array storage)';
  return 'none';
};

/**
 * Samples memory with the best available API. In Node it is the process's
 * peak resident memory so far. Without cross-origin isolation a browser
 * worker has no whole-memory API; then the result is unavailable (or, in
 * Chrome, the JS heap alone, labelled as a lower bound).
 */
export const sampleMemory = async (): Promise<Measurement<MemorySample>> => {
  const g = apis();
  if (g.crossOriginIsolated && typeof g.performance.measureUserAgentSpecificMemory === 'function') {
    try {
      const result = await g.performance.measureUserAgentSpecificMemory();
      return { status: 'measured', value: { scope: 'total', kind: 'current', bytes: result.bytes, api: 'measureUserAgentSpecificMemory' } };
    } catch { /* fall through */ }
  }
  if (typeof g.process?.resourceUsage === 'function') {
    // maxRSS is in KiB on every platform (libuv normalises macOS).
    return { status: 'measured', value: { scope: 'process', kind: 'high-water', bytes: g.process.resourceUsage().maxRSS * 1024, api: 'process.resourceUsage().maxRSS' } };
  }
  if (g.performance.memory?.usedJSHeapSize) {
    return { status: 'measured', value: { scope: 'js-heap', kind: 'current', bytes: g.performance.memory.usedJSHeapSize, api: 'performance.memory.usedJSHeapSize' } };
  }
  return { status: 'unavailable', reason: 'This worker has no memory API (a whole-worker measurement needs cross-origin isolation).' };
};

/**
 * Any measured scope is a lower bound of the worker's memory, so exceeding
 * the limit with it proves the limit was exceeded. Nothing is concluded from
 * an unavailable sample, and nothing can be stopped mid-trial.
 */
const overLimit = (sample: Measurement<MemorySample>, limitMb: number | null): boolean =>
  limitMb !== null && sample.status === 'measured' && sample.value.bytes > limitMb * 1024 * 1024;

const counted = (algorithm: SolverAlgorithm<State, SolverMove>, spec: PerformanceSpec, before: SearchCounters): Measurement<SearchCounters> =>
  (algorithm.searchMetricsIn ?? []).includes(spec.moveSystem)
    ? { status: 'measured', value: searchCountersSince(before) }
    : { status: 'unavailable', reason: 'Not reported: this solver has search paths the counters do not cover in this move system.' };

const modelFor = async (spec: PerformanceSpec): Promise<Model> => {
  await loadMoveSystemData(spec.moveSystem, spec.level);
  return (isCompact(spec) ? (await prepareLevel5()).model : createMengerPuzzleModel(spec.moveSystem)) as Model;
};

/** Scrambles every ranked seed and the cold-start seed once with the reference generator set, in its own worker. */
export const generateProblems = async (spec: PerformanceSpec, now: () => number = () => performance.now()): Promise<{ problems: ProblemInput[]; scrambleMs: number }> => {
  const started = now();
  const model = await modelFor(spec);
  const reference = supportedAlgorithm(spec.scrambleAlgorithmId, spec);
  const solved = model.createState(spec.level);
  const pool = reference.scrambleMovePool ? (state: State) => reference.scrambleMovePool!(model, state) : undefined;
  const problems = [...spec.seeds, spec.coldSeed].map((seed) => {
    const { state } = scrambleState(model, solved, createSeededRng(seed), spec.length, pool);
    return { seed, input: encodeInput(state), fingerprint: model.stateFingerprint(state), displaced: displacedCells(state) };
  });
  return { problems, scrambleMs: now() - started };
};

/**
 * Runs one solver through its phases in this (fresh) worker:
 *   setup    harness only: catalog, model, canonical state;
 *   prepare  the solver's `prepare` hook, else one solve of the solved cube;
 *   cold     the unranked cold-start problem, straight after preparation;
 *   prepared every ranked problem from `fromIndex`, in the prepared state.
 * Inputs are decoded and checked against the scrambler's fingerprint before
 * each timer starts. Every phase announces itself so the page can enforce
 * the time limit by terminating this worker.
 */
export const evaluateSolver = async (
  request: Extract<PerformanceRequest, { kind: 'perf-evaluate' }>,
  post: (message: PerformanceMessage) => void,
  now: () => number = () => performance.now(),
): Promise<void> => {
  const { spec, problems, fromIndex, coldProblem, memoryLimitMb } = request;
  const runCold = coldProblem !== null;
  const algorithm = supportedAlgorithm(request.algorithmId, spec);

  post({ kind: 'perf-phase-start', phase: 'setup' });
  const setupStarted = now();
  await loadMoveSystemData(spec.moveSystem, spec.level);
  // The compact model shares the Level 5 solver's group, so it is built by
  // preparation; every other model is harness and built here.
  let model: Model | undefined = isCompact(spec) ? undefined : createMengerPuzzleModel(spec.moveSystem) as Model;
  let solved: State | undefined = model?.createState(spec.level);
  // The cold input is decoded before preparation starts, so the cold
  // interval below contains no harness work.
  const rawDecode = (problem: ProblemInput): State => problem.input.kind === 'geo'
    ? { kind: 'geo', level: spec.level, moveSystem: 'inner-square', siteOf: problem.input.siteOf.slice(), rotation: problem.input.rotation.slice() }
    : decodeInput(problem.input, solved!);
  const coldInput = coldProblem ? rawDecode(coldProblem) : undefined;
  post({ kind: 'perf-setup', ms: now() - setupStarted, goal: algorithm.goal ?? 'exact' });

  const verify = (problem: ProblemInput, state: State): void => {
    if (model!.stateFingerprint(state) !== problem.fingerprint) throw new Error(`Seed ${problem.seed}: decoded input differs from the scrambled state`);
  };

  post({ kind: 'perf-phase-start', phase: 'prepare' });
  const prepareStarted = now();
  const prepareBefore = readSearchCounters();
  let method: 'hook' | 'warm-up-solve' = 'hook';
  let prepareNotes = '';
  if (algorithm.prepare) {
    await algorithm.prepare((model ?? createMengerPuzzleModel(spec.moveSystem)) as Model, spec.level, spec.moveSystem);
    model ??= (await prepareLevel5()).model as Model;
  } else {
    model ??= await modelFor(spec);
    method = 'warm-up-solve';
    const warm = await algorithm.solve(model, model.createState(spec.level));
    prepareNotes = warm.success ? '' : `Warm-up solve failed: ${warm.notes}`;
  }
  const prepareMs = now() - prepareStarted;
  solved ??= model.createState(spec.level);
  const scope = method === 'hook'
    ? isCompact(spec) ? 'prepare(): Level 5 catalog, group, orbits, signature basis and tools (the compact model shares this group, so its build is charged here).' : 'prepare(): libraries and tables the solver would otherwise build on first use.'
    : 'Proxy: one solve of the solved cube. It includes that trivial solve and misses work a solver defers to real inputs.';
  post({ kind: 'perf-prepared', record: { status: 'solved', ms: prepareMs, method, scope, search: counted(algorithm, spec, prepareBefore), notes: prepareNotes } });

  const trial = async (problem: ProblemInput, kind: 'cold' | 'prepared', decoded?: State): Promise<{ record: TrialRecord; endedAt: number }> => {
    const input = decoded ?? rawDecode(problem);
    if (!decoded) verify(problem, input);
    post({ kind: 'perf-phase-start', phase: kind, seed: problem.seed });
    const before = readSearchCounters();
    const started = now();
    let status: TrialStatus = 'failed';
    let moveCount: number | undefined;
    let notes = '';
    try {
      const result = await algorithm.solve(model!, input);
      status = result.success ? 'solved' : 'failed';
      moveCount = result.success ? result.move_count : undefined;
      notes = result.success ? '' : result.notes;
    } catch (cause) {
      notes = cause instanceof Error ? cause.message : String(cause);
    }
    const endedAt = now();
    const search = counted(algorithm, spec, before);
    // A pre-decoded input is checked after the timed solve, on a fresh copy.
    if (decoded) verify(problem, rawDecode(problem));
    const memoryAfter = await sampleMemory();
    if (status === 'solved' && overLimit(memoryAfter, memoryLimitMb)) {
      status = 'memory-limit';
      notes = `Measured ${(memoryAfter.status === 'measured' ? memoryAfter.value.bytes / 2 ** 20 : 0).toFixed(0)} MB (${memoryAfter.status === 'measured' ? memoryAfter.value.api : ''}) exceeds the ${memoryLimitMb} MB limit; checked after the trial, not enforced while it ran.`;
    }
    return { record: { seed: problem.seed, kind, status, solveMs: endedAt - started, moveCount, notes, search, memoryAfter, afterRestart: !runCold }, endedAt };
  };

  if (coldInput) {
    const { record, endedAt } = await trial(coldProblem!, 'cold', coldInput);
    post({ kind: 'perf-trial', record, coldTotalMs: endedAt - prepareStarted });
  }
  for (let index = fromIndex; index < problems.length; index++) {
    post({ kind: 'perf-trial', record: (await trial(problems[index]!, 'prepared')).record });
  }
  post({ kind: 'perf-done' });
};
