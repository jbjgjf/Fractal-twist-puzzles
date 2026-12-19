import type { MoveSystem } from '@menger/engine';
import type { SearchCounters, SolverGoal } from '@menger/solver-core';
import type { SerializedCubieState } from '../solverWorkerProtocol';

/**
 * A value that was measured, estimated from other measurements, or is not
 * available. Estimated and unavailable values are never shown or used as
 * measurements.
 */
export type Measurement<T> =
  | { status: 'measured'; value: T }
  | { status: 'estimated'; value: T; basis: string }
  | { status: 'unavailable'; reason: string };

/** Outcome of one timed phase. */
export type TrialStatus = 'solved' | 'failed' | 'timeout' | 'memory-limit' | 'crashed' | 'not-run';

export interface MemorySample {
  /** `total`: the worker's whole agent; `process`: Node RSS; `js-heap`: JS heap only (lower bound). */
  scope: 'total' | 'process' | 'js-heap';
  /** `current`: the reading when sampled; `high-water`: the realm's peak so far (Node `maxRSS`). */
  kind: 'current' | 'high-water';
  bytes: number;
  api: string;
}

export interface MeasurementLimits {
  /** Applied to setup, preparation and every solve; the worker is terminated when it is exceeded. */
  timeLimitMs: number;
  /** Requested ceiling in MB, or null. Browsers cannot enforce it; see `memoryLimitEnforcement`. */
  memoryLimitMb: number | null;
}

export interface PerformanceSpec {
  moveSystem: MoveSystem;
  level: number;
  algorithmIds: string[];
  /** Whose declared generator set scrambles the shared inputs. */
  scrambleAlgorithmId: string;
  /** Ranked problems: every solver solves each once in its prepared state. */
  seeds: number[];
  /** An extra, unranked problem for the cold start, so no ranked problem is a re-solve. */
  coldSeed: number;
  length: number;
  /** The order solvers are measured in (a permutation of `algorithmIds`); defaults to `algorithmIds`. */
  runOrder?: string[];
}

/** A scrambled input as sent to every solver worker. */
export type EncodedInput =
  | { kind: 'cubies'; cubies: SerializedCubieState[] }
  | { kind: 'geo'; siteOf: Int32Array; rotation: Uint8Array };

export interface ProblemInput {
  seed: number;
  input: EncodedInput;
  /** The scrambling model's fingerprint of the state; each solver worker re-derives it. */
  fingerprint: string;
  /** Cells away from home or turned. */
  displaced: number;
}

export interface TrialRecord {
  seed: number;
  kind: 'cold' | 'prepared';
  status: TrialStatus;
  /** Wall time of the `solve` call, when it returned. */
  solveMs?: number;
  moveCount?: number;
  notes: string;
  search: Measurement<SearchCounters>;
  memoryAfter: Measurement<MemorySample>;
  /** Ran in a worker restarted after an earlier timeout or crash. */
  afterRestart: boolean;
}

export interface PreparationRecord {
  status: TrialStatus;
  ms?: number;
  /** `hook`: the solver's own `prepare`; `warm-up-solve`: one solve of the solved cube (proxy). */
  method: 'hook' | 'warm-up-solve';
  scope: string;
  search: Measurement<SearchCounters>;
  notes: string;
}

export interface SolverEvaluation {
  algorithmId: string;
  goal: SolverGoal;
  /** new Worker() until its module finished loading (harness, not charged to the solver). */
  workerStartMs: Measurement<number>;
  /** Model, catalog and input decoding (harness, not charged to the solver). */
  setupMs: Measurement<number>;
  preparation: PreparationRecord;
  /** One interval: preparation start until the end of the first (cold) solve. */
  coldTotalMs: Measurement<number>;
  trials: TrialRecord[];
  memoryPeak: Measurement<MemorySample>;
  /** Workers started again after a timeout or crash, with their preparation times. */
  restarts: Array<{ afterSeed: number; reason: TrialStatus; preparationMs?: number }>;
  /** Every decoded input matched the scrambling worker's fingerprint (a mismatch aborts the run). */
  inputsVerified: boolean;
}

export interface MeasurementEnvironment {
  runtime: 'browser' | 'node';
  userAgent: string;
  hardwareConcurrency: number | null;
  crossOriginIsolated: boolean;
  memoryApi: string;
  /**
   * How a memory limit is applied. Never a hard cap on all memory:
   *   checked-after-phase  a measured sample above the limit marks the trial (browsers);
   *   js-heap-capped       also each solver process's V8 heap is capped, and exceeding it
   *                        stops the process (Node CLI; typed arrays are outside this cap).
   */
  memoryLimitEnforcement: 'checked-after-phase' | 'js-heap-capped';
}

export interface PerformanceReport {
  version: 1;
  spec: PerformanceSpec;
  limits: MeasurementLimits;
  environment: MeasurementEnvironment;
  /** `fingerprintHash`: see `hashFingerprint`; the cold-start input has `ranked: false`. */
  inputs: Array<{ seed: number; fingerprintHash: string; displaced: number; ranked: boolean }>;
  /** Input generation in its own worker (harness). */
  scrambleMs: number;
  solverOrder: string[];
  evaluations: SolverEvaluation[];
  startedAt: string;
  finishedAt: string;
  cancelled: boolean;
}

export type PerformancePhase = 'setup' | 'prepare' | 'cold' | 'prepared';

export type PerformanceRequest =
  | { kind: 'perf-inputs'; spec: PerformanceSpec }
  | {
      kind: 'perf-evaluate';
      spec: PerformanceSpec;
      algorithmId: string;
      /** Ranked problems, in seed order. */
      problems: ProblemInput[];
      /** Index into `problems` of the first prepared trial (non-zero after a restart). */
      fromIndex: number;
      /** The unranked cold-start problem, or null when the cold run is already done. */
      coldProblem: ProblemInput | null;
      memoryLimitMb: number | null;
    };

export type PerformanceMessage =
  | { kind: 'perf-ready' }
  | { kind: 'perf-inputs-result'; problems: ProblemInput[]; scrambleMs: number; memoryApi: string }
  | { kind: 'perf-phase-start'; phase: PerformancePhase; seed?: number }
  | { kind: 'perf-setup'; ms: number; goal: SolverGoal }
  | { kind: 'perf-prepared'; record: PreparationRecord }
  | { kind: 'perf-trial'; record: TrialRecord; coldTotalMs?: number }
  | { kind: 'perf-done' }
  | { kind: 'perf-error'; message: string };
