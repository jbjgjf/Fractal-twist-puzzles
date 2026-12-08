import type { TwistAngle } from '@menger/engine';
import type { PuzzleModel } from './puzzleModel';
import type { SolverMove } from '../algorithm/types';
import { replayGeoAtoms, type GeoGroup } from '../algorithms/mengerGeoGroup';

/**
 * Typed-array puzzle state: piece p (named by its home site) sits at
 * siteOf[p] with cube rotation rotation[p]. Used where the engine's
 * Cubie/Quaternion state does not fit in memory (Level 5 in a browser worker:
 * 3.2M cells and 2.76M targets need ~3.4 GB of JS heap there).
 */
export interface GeoPuzzleState {
  readonly kind: 'geo';
  level: number;
  moveSystem: 'inner-square';
  siteOf: Int32Array;
  rotation: Uint8Array;
}
export const isGeoPuzzleState = (state: unknown): state is GeoPuzzleState => (state as GeoPuzzleState | undefined)?.kind === 'geo';

/** Atom index <-> SolverMove, sharing one move object per atom. */
export interface GeoMoveCodec { atomOf(move: SolverMove): number; moveOf(atom: number): SolverMove }

/**
 * The same move semantics as the engine model, on a GeoGroup: the group's
 * atoms were checked against the engine-validated SparseGroup entry for entry
 * at levels 3-4 (research/inner-square-expanded/level5/geo-group-audit.ts) and
 * against engine turns at level 5 (certify-l5.ts).
 */
export const createGeoPuzzleModel = (g: GeoGroup, codec: GeoMoveCodec): PuzzleModel<GeoPuzzleState, SolverMove> => ({
  id: 'menger-cube+inner-square',
  levelsSupported: [g.level],
  createState: (level) => {
    if (level !== g.level) throw new Error(`This compact model is built for level ${g.level}`);
    return { kind: 'geo', level, moveSystem: 'inner-square', siteOf: Int32Array.from({ length: g.N }, (_, i) => i), rotation: new Uint8Array(g.N) };
  },
  cloneState: (state) => ({ ...state, siteOf: state.siteOf.slice(), rotation: state.rotation.slice() }),
  // Two million atoms: callers sample a declared pool instead of enumerating.
  legalMoves: () => { throw new Error('Enumerate the compact model through a scramble pool'); },
  isMoveLegal: (_state, move) => { try { codec.atomOf(move); return true; } catch { return false; } },
  applyMove: (state, move) => {
    const siteOf = state.siteOf.slice(), rotation = state.rotation.slice();
    const pieceAt = new Int32Array(g.N); siteOf.forEach((s, p) => { pieceAt[s] = p; });
    replayGeoAtoms(g, [codec.atomOf(move)], siteOf, rotation, pieceAt);
    return { ...state, siteOf, rotation };
  },
  isSolved: (state) => state.siteOf.every((s, p) => s === p) && state.rotation.every((r) => r === 0),
  describeMove: (move) => move.notation,
  stateFingerprint: (state) => {
    // FNV-1a over both arrays; the full state is 3.2M cells.
    let h = 0x811c9dc5;
    for (let i = 0; i < state.siteOf.length; i++) { h = Math.imul(h ^ state.siteOf[i]!, 0x01000193); h = Math.imul(h ^ state.rotation[i]!, 0x01000193); }
    return `geo:${(h >>> 0).toString(16)}`;
  },
});

export const angleOfAtom = (a: number): TwistAngle => ([90, -90, 180] as const)[a % 3]!;
