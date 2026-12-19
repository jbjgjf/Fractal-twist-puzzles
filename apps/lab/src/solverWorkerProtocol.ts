import type { MoveSystem } from '@menger/engine';
import type { BenchmarkRunResult, BenchmarkRunSpec, SolverDebugEvent, SolverRunResult } from '@menger/solver-core';

export interface SerializedCubieState {
  id: string;
  currentPosition: [number, number, number];
  orientation: [number, number, number, number];
}

/** One solver's prepared solve of one seed, as plotted on the moves × time chart. */
export interface CompareRun {
  algorithmId: string;
  seed: number;
  /** Wall-clock time of one prepared `solve` call in the solver's own worker. */
  wallMs: number;
  moveCount: number;
  success: boolean;
  notes: string;
}

export type SolverWorkerRequest =
  | {
      kind: 'scramble';
      algorithmId: string;
      moveSystem: MoveSystem;
      level: number;
      seed: number;
      length: number;
    }
  | {
      kind: 'solve';
      algorithmId: string;
      moveSystem: MoveSystem;
      level: number;
      cubies: SerializedCubieState[];
    }
  | {
      kind: 'benchmark';
      algorithmId: string;
      moveSystem: MoveSystem;
      spec: BenchmarkRunSpec;
    };

export type SolverWorkerResponse =
  | { kind: 'debug'; event: SolverDebugEvent }
  | { kind: 'scramble-result'; result: { cubies: SerializedCubieState[]; moveCount: number } }
  | { kind: 'solve-result'; result: SolverRunResult }
  | { kind: 'benchmark-result'; result: BenchmarkRunResult }
  | { kind: 'error'; message: string; stack?: string };
