import { rotMul, rotInv } from './mengerSparseGroup';
import { atomRot, geoDest, geoSites, type GeoGroup } from './mengerGeoGroup';
import type { GeoOrbits } from './mengerGeoGroup';
import { rotationOrder } from './mengerGeoWord';

/** Sparse Z4 (or Z3) vector: column -> nonzero residue. */
export type ZVector = Map<number, number>;
/**
 * Psi is abelian, so a word realising a row of V only needs each generator
 * atom's multiplicity mod 4: rows carry generator -> exponent maps instead of
 * nested straight-line programs, keeping every normalisation word short.
 */
export type GeoCombination = Map<number, number>;

/**
 * The joint homomorphism Psi of docs/proofs/inner-square-completeness.md for a
 * GeoGroup: per orbit its sign (embedded as 0/2 in Z4), plus the abelianised
 * point holonomy (C4: rotation exponent; D4: rotation parity and reflection
 * parity, both embedded as 0/2; C3: a separate Z3 coordinate). The image V is
 * row-reduced over Z4; every basis row records the generator exponents realising it.
 */
export class GeoSignature {
  readonly phase: Array<Map<number, number[]>> = [];
  readonly columns: Array<{ four: number[]; three: number[] }> = [];
  readonly basis4 = new Map<number, { vector: ZVector; word: GeoCombination }>();
  readonly dimension4: number; readonly dimension3: number;
  generatorsInserted = 0; distinctSignatures = 0;
  private readonly atomCache = new Map<number, ZVector>();

  constructor(readonly g: GeoGroup, readonly o: GeoOrbits) {
    let d4 = o.orbits.length, d3 = 0;
    for (const h of o.freedom) {
      const phase = new Map<number, number[]>(); const col = { four: [] as number[], three: [] as number[] };
      if (h.length === 1) phase.set(0, []);
      else if (h.length === 3 || h.length === 4) {
        const q = h.find((r) => rotationOrder(r) === h.length)!; let r = 0;
        for (let i = 0; i < h.length; i++) { phase.set(r, [i]); r = rotMul[q]![r]!; }
        if (h.length === 3) col.three.push(d3++); else col.four.push(d4++);
      } else if (h.length === 8) {
        const q = h.find((r) => rotationOrder(r) === 4)!; const cyclic = [0, q, rotMul[q]![q]!, rotInv[q]!];
        const flip = h.find((r) => !cyclic.includes(r))!;
        for (let a = 0; a < 4; a++) for (let b = 0; b < 2; b++) phase.set(b ? rotMul[cyclic[a]!]![flip]! : cyclic[a]!, [2 * (a % 2), 2 * b]);
        col.four.push(d4++, d4++);
      } else throw new Error(`Uncertified point holonomy order ${h.length}`);
      this.phase.push(phase); this.columns.push(col);
    }
    this.dimension4 = d4; this.dimension3 = d3;
  }

  /** Psi of a single atom, from its selected sites. */
  atomSignature(a: number): { four: ZVector; three: ZVector } {
    const t = (a / 3) | 0, k = a - 3 * t, rot = atomRot(this.g, a);
    const four: ZVector = new Map(), three: ZVector = new Map();
    const moved = new Map<number, number>();
    for (const s of geoSites(this.g, t)) {
      const d = geoDest(this.g, t, k, s); const oi = this.o.orbitOf[s]!;
      if (d !== s) moved.set(oi, (moved.get(oi) ?? 0) + 1);
      this.addOrientation(four, three, oi, rotMul[rotInv[this.o.ref[d]!]!]![rotMul[rot]![this.o.ref[s]!]!]!);
    }
    // Quarter turns move whole 4-cycles, half turns whole 2-cycles: each is one odd cycle.
    const cycle = k === 2 ? 2 : 4;
    for (const [oi, n] of moved) if ((n / cycle) % 2) add(four, oi, 2, 4);
    return { four, three };
  }

  addOrientation(four: ZVector, three: ZVector, oi: number, tau: number): void {
    const values = this.phase[oi]!.get(tau);
    if (!values) throw new Error(`Orientation leaves point holonomy on orbit ${oi}`);
    const col = this.columns[oi]!;
    col.four.forEach((c, i) => add(four, c, values[i]!, 4));
    col.three.forEach((c, i) => add(three, c, values[i]!, 3));
  }

  /** Psi of a placed state given as siteOf/rotation arrays (piece p now at siteOf[p] with rotation[p]). */
  stateSignature(siteOf: Int32Array, rotation: Uint8Array): { four: ZVector; three: ZVector } {
    const four: ZVector = new Map(), three: ZVector = new Map();
    const seen = new Uint8Array(this.g.N);
    for (let s = 0; s < this.g.N; s++) {
      if (siteOf[s] !== s || rotation[s] !== 0) this.addOrientation(four, three, this.o.orbitOf[s]!, rotMul[rotInv[this.o.ref[siteOf[s]!]!]!]![rotMul[rotation[s]!]![this.o.ref[s]!]!]!);
      if (seen[s] || siteOf[s] === s) continue;
      let length = 0, c = s; do { seen[c] = 1; c = siteOf[c]!; length++; } while (c !== s);
      if (length % 2 === 0) add(four, this.o.orbitOf[s]!, 2, 4);
    }
    return { four, three };
  }

  /** Inserts the generator atom of every target (other angles are its powers). */
  build(progress?: (message: string) => void): void {
    const distinct = new Map<string, number>();
    const sparse: Array<{ a: number; four: ZVector; three: ZVector }> = [];
    for (let t = 0; t < this.g.T; t++) {
      const a = (this.g.mask[t]! & 1) ? 3 * t : 3 * t + 2;
      const sig = this.atomSignature(a);
      if (sig.three.size) throw new Error('An order-two or order-four atom cannot have a nonzero C3 image');
      const key = [...sig.four].sort((x, y) => x[0] - y[0]).join(';');
      if (!key || distinct.has(key)) continue;
      distinct.set(key, a); sparse.push({ a, ...sig });
      if (t % 100000 === 0) progress?.(`signatures ${t}/${this.g.T}, ${sparse.length} distinct`);
    }
    this.distinctSignatures = sparse.length;
    sparse.sort((x, y) => x.four.size - y.four.size);
    for (const { a, four } of sparse) { this.insert(four, new Map([[a, 1]])); this.generatorsInserted++; }
    progress?.(`Z4 basis ${this.basis4.size} rows from ${sparse.length} distinct generator images`);
  }

  private insert(input: ZVector, word: GeoCombination): void {
    const basis = this.basis4;
    const queue = [{ vector: new Map(input), word }];
    while (queue.length) {
      let { vector, word } = queue.pop()!;
      while (vector.size) {
        const p = minKey(vector); const value = vector.get(p)!; const row = basis.get(p);
        if (!row) {
          if (value === 3) { vector = scale(vector, 3); word = scale(word, 3); }
          basis.set(p, { vector, word });
          if (vector.get(p) === 2) {
            const doubled = scale(vector, 2);
            if (doubled.size) queue.push({ vector: doubled, word: scale(word, 2) });
          }
          break;
        }
        const pivot = row.vector.get(p)!;
        if (pivot === 2 && value % 2) { basis.delete(p); queue.push(row); continue; }
        const c = pivot === 2 ? value / 2 : value;
        subtract(vector, row.vector, c, 4); subtract(word, row.word, c, 4);
      }
    }
  }

  /** Generator exponents whose Psi cancels `vector`; throws if the vector is outside V. */
  reduce(vector: ZVector): GeoCombination {
    const v = new Map(vector); const word: GeoCombination = new Map();
    while (v.size) {
      const p = minKey(v); const row = this.basis4.get(p); const value = v.get(p)!;
      if (!row) throw new Error('Unreachable joint invariant signature');
      const pivot = row.vector.get(p)!;
      if (pivot === 2 && value % 2) throw new Error('Unreachable Z4 invariant residue');
      const c = pivot === 2 ? value / 2 : value;
      subtract(v, row.vector, c, 4); subtract(word, row.word, c, 4);
    }
    return word;
  }

  /** Psi of a word, summed from its atoms. */
  wordSignature(word: Iterable<number>): ZVector {
    const four: ZVector = new Map(); const cache = this.atomCache;
    for (const a of word) {
      let v = cache.get(a); if (!v) { const sig = this.atomSignature(a); if (sig.three.size) throw new Error('C3 image'); v = sig.four; cache.set(a, v); }
      for (const [i, x] of v) add(four, i, x, 4);
    }
    return four;
  }

  /** Checks every row against its own combination and returns the exact |V|. */
  imageOrder(): bigint {
    let order = 1n;
    for (const [p, row] of this.basis4) {
      const realised = this.wordSignature(expandCombination(row.word));
      if (realised.size !== row.vector.size || [...row.vector].some(([i, x]) => realised.get(i) !== x)) throw new Error('Basis row and its generator combination disagree');
      this.reduce(scale(row.vector, 2));
      order *= row.vector.get(p) === 1 ? 4n : 2n;
    }
    return order;
  }
}

const minKey = (v: ZVector): number => { let m = Infinity; for (const k of v.keys()) if (k < m) m = k; return m; };
const add = (v: ZVector, c: number, x: number, m: number): void => { const n = ((v.get(c) ?? 0) + x) % m; if (n) v.set(c, n); else v.delete(c); };
const subtract = (v: Map<number, number>, row: Map<number, number>, c: number, m: number): void => {
  for (const [i, x] of row) { const n = (((v.get(i) ?? 0) - c * x) % m + m) % m; if (n) v.set(i, n); else v.delete(i); }
};
const scale = (v: Map<number, number>, c: number): Map<number, number> => new Map([...v].map(([i, x]) => [i, x * c % 4] as [number, number]).filter(([, x]) => x));

/** A word with each generator atom repeated by its exponent (mod 4). */
export const expandCombination = (word: GeoCombination): number[] => {
  const out: number[] = [];
  for (const [a, n] of [...word].sort((x, y) => x[0] - y[0])) for (let i = 0; i < n; i++) out.push(a);
  return out;
};
