import test from 'node:test';
import assert from 'node:assert/strict';
import { runPerformanceComparison, type RunnerCallbacks, type WorkerLike } from '../src/performance/runner';
import type { MeasurementEnvironment, PerformanceMessage, PerformanceRequest, PerformanceSpec, ProblemInput, TrialRecord } from '../src/performance/protocol';

const unavailable = { status: 'unavailable' as const, reason: 'fake' };
// Seeds 1-3 are ranked; seed 4 is the unranked cold-start problem.
const inputs: ProblemInput[] = [1, 2, 3, 4].map((seed) => ({ seed, input: { kind: 'geo', siteOf: Int32Array.of(seed), rotation: Uint8Array.of(0) }, fingerprint: `f${seed}`, displaced: seed }));
const spec = (algorithmIds: string[], runOrder?: string[]): PerformanceSpec =>
  ({ moveSystem: 'standard', level: 2, algorithmIds, scrambleAlgorithmId: 'scrambler', seeds: [1, 2, 3], coldSeed: 4, length: 4, runOrder });
const environment: Omit<MeasurementEnvironment, 'memoryApi'> =
  { runtime: 'browser', userAgent: 'test', hardwareConcurrency: 1, crossOriginIsolated: false, memoryLimitEnforcement: 'checked-after-phase' };

type Step = PerformanceMessage | 'hang' | { crash: string };
type Evaluate = Extract<PerformanceRequest, { kind: 'perf-evaluate' }>;
type Script = (request: Evaluate) => Step[];

const trial = (seed: number, kind: 'cold' | 'prepared', afterRestart: boolean): TrialRecord =>
  ({ seed, kind, status: 'solved', solveMs: 10, moveCount: 5, notes: '', search: unavailable, memoryAfter: unavailable, afterRestart });

/** The message sequence a healthy worker sends for one evaluate request. */
const happy: Script = (request) => [
  { kind: 'perf-phase-start', phase: 'setup' }, { kind: 'perf-setup', ms: 1, goal: 'exact' },
  { kind: 'perf-phase-start', phase: 'prepare' },
  { kind: 'perf-prepared', record: { status: 'solved', ms: 5, method: 'hook', scope: 'fake', search: unavailable, notes: '' } },
  ...(request.coldProblem ? [
    { kind: 'perf-phase-start', phase: 'cold', seed: request.coldProblem.seed } as Step,
    { kind: 'perf-trial', record: trial(request.coldProblem.seed, 'cold', false), coldTotalMs: 20 } as Step,
  ] : []),
  ...request.problems.slice(request.fromIndex).flatMap((p): Step[] => [
    { kind: 'perf-phase-start', phase: 'prepared', seed: p.seed },
    { kind: 'perf-trial', record: trial(p.seed, 'prepared', request.coldProblem === null) },
  ]),
  { kind: 'perf-done' },
];

class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  terminated = false;
  requests: PerformanceRequest[] = [];
  constructor(private readonly scripts: Record<string, Script>, readyAfterMs: number) {
    FakeWorker.all.push(this);
    setTimeout(() => this.emit({ kind: 'perf-ready' }), readyAfterMs);
  }
  private emit(message: PerformanceMessage): void { if (!this.terminated) this.onmessage?.({ data: message }); }
  postMessage(request: PerformanceRequest): void {
    this.requests.push(request);
    if (request.kind === 'perf-inputs') { setTimeout(() => this.emit({ kind: 'perf-inputs-result', problems: inputs, scrambleMs: 3, memoryApi: 'none' }), 0); return; }
    const steps = this.scripts[request.algorithmId]!(request);
    const play = (i: number): void => {
      if (this.terminated || i >= steps.length) return;
      const step = steps[i]!;
      if (step === 'hang') return;
      if ('crash' in step) { this.onerror?.({ message: step.crash }); return; }
      this.emit(step);
      setTimeout(() => play(i + 1), 0);
    };
    setTimeout(() => play(0), 0);
  }
  terminate(): void { this.terminated = true; }
}

const run = (algorithmIds: string[], scripts: Record<string, Script>, options: { timeLimitMs?: number; runOrder?: string[]; readyAfterMs?: number; callbacks?: RunnerCallbacks } = {}) => {
  FakeWorker.all = [];
  let created = 0;
  return runPerformanceComparison(spec(algorithmIds, options.runOrder), { timeLimitMs: options.timeLimitMs ?? 200, memoryLimitMb: null }, environment,
    // The scrambler (first worker) is always ready at once.
    () => new FakeWorker(scripts, created++ === 0 ? 0 : options.readyAfterMs ?? 0), options.callbacks);
};
const evaluateRequest = (w: FakeWorker) => w.requests.find((r) => r.kind === 'perf-evaluate') as Evaluate | undefined;

test('every solver gets its own fresh worker; the scrambler is separate and gets terminated', async () => {
  const report = await run(['a', 'b'], { a: happy, b: happy }).done;
  assert.equal(FakeWorker.all.length, 3);
  const [scrambler, a, b] = FakeWorker.all;
  assert.deepEqual(scrambler!.requests.map((r) => r.kind), ['perf-inputs']);
  assert(FakeWorker.all.every((w) => w.terminated));
  assert.equal(evaluateRequest(a!)!.algorithmId, 'a');
  assert.equal(evaluateRequest(b!)!.algorithmId, 'b');
  // Identical inputs, and nothing from the scrambler beyond them; the cold seed is not a ranked problem.
  assert.deepEqual(evaluateRequest(a!)!.problems.map((p) => p.fingerprint), ['f1', 'f2', 'f3']);
  assert.deepEqual(evaluateRequest(b!)!.problems.map((p) => p.fingerprint), ['f1', 'f2', 'f3']);
  assert.equal(evaluateRequest(a!)!.coldProblem!.seed, 4);
  assert.deepEqual(report.evaluations.map((e) => [e.algorithmId, e.trials.length, e.coldTotalMs.status, e.workerStartMs.status]), [['a', 4, 'measured', 'measured'], ['b', 4, 'measured', 'measured']]);
  assert.deepEqual(report.inputs.map((i) => [i.seed, i.ranked]), [[1, true], [2, true], [3, true], [4, false]]);
  // Reports keep a short hash, not the (possibly megabyte-long) fingerprint.
  assert.match(report.inputs[0]!.fingerprintHash, /^[0-9a-f]{14}:2$/);
  assert.notEqual(report.inputs[0]!.fingerprintHash, report.inputs[1]!.fingerprintHash);
  assert.equal(report.environment.memoryLimitEnforcement, 'checked-after-phase');
});

test('solvers are measured in runOrder and reported in listed order', async () => {
  const report = await run(['a', 'b', 'c'], { a: happy, b: happy, c: happy }, { runOrder: ['c', 'a', 'b'] }).done;
  assert.deepEqual(FakeWorker.all.slice(1).map((w) => evaluateRequest(w)!.algorithmId), ['c', 'a', 'b']);
  assert.deepEqual(report.solverOrder, ['c', 'a', 'b']);
  assert.deepEqual(report.evaluations.map((e) => e.algorithmId), ['a', 'b', 'c']);
  await assert.rejects(run(['a', 'b'], { a: happy, b: happy }, { runOrder: ['a', 'a'] }).done, /permutation/);
});

test('a hanging prepared trial times out, its worker is terminated and the rest run in a restarted worker', async () => {
  let calls = 0;
  const flaky: Script = (request) => {
    calls++;
    const steps = happy(request);
    // The first worker hangs while solving seed 2.
    const seed2 = steps.findIndex((s) => typeof s === 'object' && 'kind' in s && s.kind === 'perf-phase-start' && s.phase === 'prepared' && s.seed === 2);
    if (calls === 1) return [...steps.slice(0, seed2 + 1), 'hang'];
    return steps;
  };
  const report = await run(['slow'], { slow: flaky }, { timeLimitMs: 60 }).done;
  const [evaluation] = report.evaluations;
  assert.equal(FakeWorker.all.length, 3);
  assert(FakeWorker.all[1]!.terminated);
  const restart = FakeWorker.all[2]!.requests[0] as Evaluate;
  assert.equal(restart.fromIndex, 2);
  assert.equal(restart.coldProblem, null);
  assert.deepEqual(evaluation!.trials.map((t) => [t.kind, t.seed, t.status, t.afterRestart]), [
    ['cold', 4, 'solved', false], ['prepared', 1, 'solved', false], ['prepared', 2, 'timeout', false], ['prepared', 3, 'solved', true],
  ]);
  assert.deepEqual(evaluation!.restarts.map((r) => [r.afterSeed, r.reason, r.preparationMs]), [[2, 'timeout', 5]]);
  assert.equal(evaluation!.preparation.ms, 5);
});

test('worker crashes are recorded as crashed, or as memory-limit when the runtime says so', async () => {
  const crashAt = (message: string): Script => (request) => {
    const steps = happy(request);
    // Crash during the cold solve (after its phase-start, before its result).
    return request.coldProblem ? [...steps.slice(0, 5), { crash: message }] : steps;
  };
  const report = await run(['oom', 'bug'], { oom: crashAt('Uncaught RangeError: Array buffer allocation failed'), bug: crashAt('TypeError: x is undefined') }).done;
  assert.deepEqual(report.evaluations.map((e) => e.trials.find((t) => t.kind === 'cold')!.status), ['memory-limit', 'crashed']);
  // The cold crash does not skip the ranked problems: all three are still measured after a restart.
  assert.deepEqual(report.evaluations.map((e) => e.trials.filter((t) => t.kind === 'prepared' && t.status === 'solved').length), [3, 3]);
});

test('a preparation failure leaves every trial not run, and the declared goal still groups the solver', async () => {
  const hangInPrepare: Script = (request) => [...happy(request).slice(0, 3), 'hang'];
  const crashInSetup: Script = () => [{ kind: 'perf-phase-start', phase: 'setup' }, { crash: 'boom' }];
  const report = await run(['stuck', 'broken'], { stuck: hangInPrepare, broken: crashInSetup }, {
    timeLimitMs: 40,
    callbacks: { declaredGoal: (id) => (id === 'broken' ? 'any-orientation' : undefined) },
  }).done;
  const [stuck, broken] = report.evaluations;
  assert.equal(stuck!.preparation.status, 'timeout');
  assert.deepEqual(stuck!.trials.map((t) => t.status), ['not-run', 'not-run', 'not-run', 'not-run']);
  assert.equal(broken!.preparation.status, 'crashed');
  assert.equal(broken!.goal, 'any-orientation');
  // No restart loop: one worker per solver plus the scrambler.
  assert.equal(FakeWorker.all.length, 3);
});

test('cancelling stops the current worker and returns a partial report', async () => {
  const running = run(['first', 'second'], { first: (request) => [...happy(request).slice(0, 5), 'hang'], second: happy }, { timeLimitMs: 10_000 });
  setTimeout(() => running.cancel(), 30);
  const report = await running.done;
  assert.equal(report.cancelled, true);
  assert.deepEqual(report.evaluations.map((e) => e.algorithmId), ['first']);
  assert(report.evaluations[0]!.trials.every((t) => t.status === 'not-run'));
  assert(FakeWorker.all.every((w) => w.terminated));
});

test('cancelling while a solver worker is still loading stops it before it is given work', async () => {
  const running = run(['slow-to-load'], { 'slow-to-load': happy }, { timeLimitMs: 10_000, readyAfterMs: 200 });
  setTimeout(() => running.cancel(), 30);
  const report = await running.done;
  assert.equal(report.cancelled, true);
  const solverWorker = FakeWorker.all[1]!;
  assert(solverWorker.terminated);
  assert.equal(evaluateRequest(solverWorker), undefined);
  assert(report.evaluations[0]!.trials.every((t) => t.status === 'not-run'));
});
