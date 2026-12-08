import { rotMul, rotInv, ROT_ID } from './mengerSparseGroup';
import { atomRot, geoContains, geoDest, geoSites, inverseGeoAtom, type GeoGroup } from './mengerGeoGroup';

/** Net action of a word on the given start sites: start -> [destination, rotation]; identity entries omitted. */
export type GeoAction = Map<number, [number, number]>;

/** Traces each start site through the word. Selected sites rotate even when their position is fixed. */
export const geoActionOver = (g: GeoGroup, word: ArrayLike<number>, sites: Iterable<number>): GeoAction => {
  const out: GeoAction = new Map();
  for (const start of sites) {
    let s = start, r = ROT_ID;
    for (let i = 0; i < word.length; i++) {
      const a = word[i]!; const t = (a / 3) | 0;
      if (!geoContains(g, t, s)) continue;
      r = rotMul[atomRot(g, a)]![r]!; s = geoDest(g, t, a - 3 * t, s);
    }
    if (s !== start || r !== ROT_ID) out.set(start, [s, r]);
  }
  return out;
};

/** Full action: traces the union of all supports, so only for short words of small atoms. */
export const geoFullAction = (g: GeoGroup, word: ArrayLike<number>): GeoAction => {
  const support = new Set<number>();
  for (let i = 0; i < word.length; i++) for (const s of geoSites(g, (word[i]! / 3) | 0)) support.add(s);
  return geoActionOver(g, word, support);
};

export const geoInverseWord = (word: ArrayLike<number>): number[] => {
  const out: number[] = [];
  for (let i = word.length - 1; i >= 0; i--) out.push(inverseGeoAtom(word[i]!));
  return out;
};

/** Local orientation of a transition s -> t with world rotation r, in the orbit frame. */
export const localRotation = (ref: Uint8Array, s: number, t: number, r: number): number => rotMul[rotInv[ref[t]!]!]![rotMul[r]![ref[s]!]!]!;

export const rotationOrder = (r: number): number => { let t = r, n = 1; while (t !== ROT_ID) { t = rotMul[r]![t]!; n++; } return n; };
