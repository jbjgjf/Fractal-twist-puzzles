import { Quaternion } from 'three';
import type { Cubie, MengerPuzzleState } from '@menger/engine';
import type { GeoPuzzleState } from '@menger/solver-core';
import type { SerializedCubieState } from '../solverWorkerProtocol';
import type { EncodedInput } from './protocol';

export const serializeCubies = (cubies: Cubie[]): SerializedCubieState[] => cubies.map((c) => ({
  id: c.id,
  currentPosition: [...c.currentPosition],
  orientation: [c.orientation.x, c.orientation.y, c.orientation.z, c.orientation.w],
}));

/** Places serialized cells onto a fresh canonical state (ids must match one to one). */
export const restoreCubies = (canonical: Cubie[], serialized: SerializedCubieState[]): Cubie[] => {
  const byId = new Map(serialized.map((cubie) => [cubie.id, cubie]));
  return canonical.map((cubie) => {
    const saved = byId.get(cubie.id);
    if (!saved) throw new Error(`Worker input is missing cubie ${cubie.id}.`);
    return { ...cubie, currentPosition: [...saved.currentPosition], orientation: new Quaternion(...saved.orientation) };
  });
};

const isGeo = (state: MengerPuzzleState | GeoPuzzleState): state is GeoPuzzleState => (state as GeoPuzzleState).kind === 'geo';

export const encodeInput = (state: MengerPuzzleState | GeoPuzzleState): EncodedInput =>
  isGeo(state)
    ? { kind: 'geo', siteOf: state.siteOf.slice(), rotation: state.rotation.slice() }
    : { kind: 'cubies', cubies: serializeCubies(state.cubies) };

/** A fresh solver input; `solved` supplies the canonical engine state or the compact model's shape. */
export const decodeInput = (input: EncodedInput, solved: MengerPuzzleState | GeoPuzzleState): MengerPuzzleState | GeoPuzzleState => {
  if (input.kind === 'geo') {
    if (!isGeo(solved)) throw new Error('A compact input needs the compact model.');
    return { ...solved, siteOf: input.siteOf.slice(), rotation: input.rotation.slice() };
  }
  if (isGeo(solved)) throw new Error('A cubie input needs the engine model.');
  return { ...solved, cubies: restoreCubies(solved.cubies, input.cubies) };
};

/** Cells away from home or turned. */
export const displacedCells = (state: MengerPuzzleState | GeoPuzzleState): number => {
  if (isGeo(state)) {
    let n = 0;
    for (let p = 0; p < state.siteOf.length; p++) if (state.siteOf[p] !== p || state.rotation[p] !== 0) n++;
    return n;
  }
  return state.cubies.filter((c) => c.currentPosition.some((v, i) => v !== c.homePosition[i])
    || Math.abs(Math.abs(c.orientation.w) - 1) > 1e-9).length;
};
