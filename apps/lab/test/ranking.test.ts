import test from 'node:test';
import assert from 'node:assert/strict';
import { rankSolvers, trialCost, type CostSettings } from '../src/performance/ranking';
import type { PerformanceReport, SolverEvaluation, TrialRecord, TrialStatus } from '../src/performance/protocol';

const unavailable = { status: 'unavailable' as const, reason: 'test' };
const trial = (seed: number, status: TrialStatus, solveMs?: number, moveCount?: number): TrialRecord =>
  ({ seed, kind: 'prepared', status, solveMs, moveCount, notes: '', search: unavailable, memoryAfter: unavailable, afterRestart: false });
const solver = (algorithmId: string, preparationMs: number, trials: TrialRecord[], goal: 'exact' | 'any-orientation' = 'exact'): SolverEvaluation => ({
  algorithmId, goal, workerStartMs: unavailable, setupMs: unavailable,
  preparation: { status: 'solved', ms: preparationMs, method: 'hook', scope: '', search: unavailable, notes: '' },
  coldTotalMs: unavailable, trials, memoryPeak: unavailable, restarts: [], inputsVerified: true,
});
const report = (seeds: number[], evaluations: SolverEvaluation[]): PerformanceReport => ({
  version: 1, spec: { moveSystem: 'standard', level: 2, algorithmIds: evaluations.map((e) => e.algorithmId), scrambleAlgorithmId: 'x', seeds, coldSeed: seeds.length + 1, length: 5 },
  limits: { timeLimitMs: 1000, memoryLimitMb: null },
  environment: { runtime: 'node', userAgent: '', hardwareConcurrency: null, crossOriginIsolated: false, memoryApi: 'none', memoryLimitEnforcement: 'checked-after-phase' },
  inputs: [], scrambleMs: 0, solverOrder: [], evaluations, startedAt: '', finishedAt: '', cancelled: false,
});
const order = (r: PerformanceReport, settings: CostSettings) => rankSolvers(r, settings).flatMap((g) => g.standings.map((s) => `${s.rank}:${s.algorithmId}`));

test('cost = preparation / N + prepared solve + moves × weight, in seconds', () => {
  const cost = trialCost(6000, trial(1, 'solved', 500, 1000), { secondsPerMove: 0.002, amortizeOver: 3 })!;
  assert.equal(cost.preparationShareS, 2);
  assert.equal(cost.solveS, 0.5);
  assert.equal(cost.movesS, 2);
  assert.equal(cost.totalS, 4.5);
  assert.equal(trialCost(6000, trial(1, 'timeout'), { secondsPerMove: 0, amortizeOver: 1 }), undefined);
  assert.throws(() => trialCost(0, trial(1, 'solved', 1, 1), { secondsPerMove: 0, amortizeOver: 0 }));
  assert.throws(() => trialCost(0, trial(1, 'solved', 1, 1), { secondsPerMove: -1, amortizeOver: 1 }));
});

test('the weight per move changes the order between a fast long solver and a slow short one', () => {
  const r = report([1, 2], [
    solver('fast-long', 0, [trial(1, 'solved', 100, 10_000), trial(2, 'solved', 100, 10_000)]),
    solver('slow-short', 0, [trial(1, 'solved', 5_000, 100), trial(2, 'solved', 5_000, 100)]),
  ]);
  assert.deepEqual(order(r, { secondsPerMove: 0, amortizeOver: 1 }), ['1:fast-long', '2:slow-short']);
  assert.deepEqual(order(r, { secondsPerMove: 0.001, amortizeOver: 1 }), ['1:slow-short', '2:fast-long']);
});

test('amortizing preparation over more problems favours the heavy-preparation solver', () => {
  const r = report([1], [
    solver('heavy-prep', 60_000, [trial(1, 'solved', 100, 100)]),
    solver('light-prep', 0, [trial(1, 'solved', 5_000, 100)]),
  ]);
  assert.deepEqual(order(r, { secondsPerMove: 0, amortizeOver: 1 }), ['1:light-prep', '2:heavy-prep']);
  assert.deepEqual(order(r, { secondsPerMove: 0, amortizeOver: 100 }), ['1:heavy-prep', '2:light-prep']);
});

test('success rate comes first: a timed-out problem cannot make a solver cheaper', () => {
  const r = report([1, 2], [
    solver('cheap-but-times-out', 0, [trial(1, 'solved', 1, 1), trial(2, 'timeout')]),
    solver('slow-but-complete', 0, [trial(1, 'solved', 9_000, 9_000), trial(2, 'solved', 9_000, 9_000)]),
  ]);
  const [group] = rankSolvers(r, { secondsPerMove: 1, amortizeOver: 1 });
  assert.deepEqual(group!.standings.map((s) => [s.algorithmId, s.rank]), [['slow-but-complete', 1], ['cheap-but-times-out', 2]]);
  const failing = group!.standings[1]!;
  assert.equal(failing.successRate, 0.5);
  assert.equal(failing.failures.timeout, 1);
});

test('equal success rates compare only the problems both solved; failure kinds are counted apart', () => {
  const r = report([1, 2, 3], [
    // Each fails a different problem; the expensive problem 3 is solved only by "a".
    solver('a', 0, [trial(1, 'solved', 1_000, 10), trial(2, 'memory-limit'), trial(3, 'solved', 90_000, 10)]),
    solver('b', 0, [trial(1, 'solved', 2_000, 10), trial(2, 'solved', 2_000, 10), trial(3, 'crashed')]),
  ]);
  const [group] = rankSolvers(r, { secondsPerMove: 0, amortizeOver: 1 });
  assert.deepEqual(group!.standings.map((s) => s.algorithmId), ['a', 'b']);
  assert.deepEqual(group!.standings[0]!.comparedSeeds, [1]);
  assert.equal(group!.standings[0]!.failures['memory-limit'], 1);
  assert.equal(group!.standings[1]!.failures.crashed, 1);
});

test('identical costs tie; a shared rate with no common solved problem is incomparable', () => {
  const tie = report([1], [solver('x', 0, [trial(1, 'solved', 10, 10)]), solver('y', 0, [trial(1, 'solved', 10, 10)]), solver('z', 0, [trial(1, 'solved', 20, 10)])]);
  const [g1] = rankSolvers(tie, { secondsPerMove: 0, amortizeOver: 1 });
  assert.deepEqual(g1!.standings.map((s) => [s.algorithmId, s.rank, s.relation]), [['x', 1, 'tie'], ['y', 1, 'tie'], ['z', 3, 'ranked']]);
  const disjoint = report([1, 2], [solver('p', 0, [trial(1, 'solved', 10, 10), trial(2, 'failed')]), solver('q', 0, [trial(1, 'failed'), trial(2, 'solved', 99, 99)])]);
  const [g2] = rankSolvers(disjoint, { secondsPerMove: 0, amortizeOver: 1 });
  assert.deepEqual(g2!.standings.map((s) => [s.rank, s.relation]), [[1, 'incomparable'], [1, 'incomparable']]);
});

test('problems without a record count as not run, and different goals are ranked apart', () => {
  const r = report([1, 2], [
    solver('exact', 0, [trial(1, 'solved', 10, 10)]),
    solver('rotation', 0, [trial(1, 'solved', 1, 1), trial(2, 'solved', 1, 1)], 'any-orientation'),
  ]);
  const groups = rankSolvers(r, { secondsPerMove: 0, amortizeOver: 1 });
  assert.deepEqual(groups.map((g) => g.goal), ['exact', 'any-orientation']);
  assert.equal(groups[0]!.standings[0]!.failures['not-run'], 1);
  assert.equal(groups[0]!.standings[0]!.rank, 1);
});

test('a failed preparation leaves no solved problem', () => {
  const failed = solver('broken', 0, [trial(1, 'not-run')]);
  failed.preparation = { ...failed.preparation, status: 'timeout', ms: undefined };
  const [group] = rankSolvers(report([1], [failed, solver('ok', 0, [trial(1, 'solved', 1, 1)])]), { secondsPerMove: 0, amortizeOver: 1 });
  assert.deepEqual(group!.standings.map((s) => [s.algorithmId, s.rank, s.solved]), [['ok', 1, 1], ['broken', 2, 0]]);
});
