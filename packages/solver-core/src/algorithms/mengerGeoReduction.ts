import { rotMul, rotInv } from './mengerSparseGroup';
import { atomRot, geoContains, geoDest, geoSites, inverseGeoAtom, replayGeoAtoms, type GeoGroup, type GeoOrbits } from './mengerGeoGroup';
import { geoSiteTree, type GeoIncidence } from './mengerGeoTransport';
import { expandCombination, type GeoSignature } from './mengerGeoSignature';
import { geoActionOver, geoInverseWord, type GeoAction } from './mengerGeoWord';

/** Certified tool words as atom indices (see certify-l5.ts). */
export interface GeoToolData {
  cycles: Map<number, number[]>;
  twisters: Map<number, Map<string, number[]>>;
}

/**
 * Per-orbit stabilizer chain of atom trees. Tree A (all atoms) reaches every
 * site from x; tree B (atoms fixing x) reaches every site but x from y; tree C
 * (atoms fixing x and y) reaches every remaining site from z. Each is an
 * exhaustive cheapest-path search; an orbit whose chain is incomplete is
 * rejected when it is built, never silently skipped.
 */
export class GeoChain {
  readonly pa: Int32Array; readonly aa: Int32Array;
  readonly pb: Int32Array; readonly ab: Int32Array;
  readonly pc: Int32Array; readonly ac: Int32Array;
  readonly base = new Map<number, [number, number, number]>();
  private readonly depth: Uint16Array;
  visited = 0;
  constructor(readonly g: GeoGroup, readonly o: GeoOrbits, readonly inc: GeoIncidence) {
    const n = g.N;
    this.pa = new Int32Array(n).fill(-1); this.aa = new Int32Array(n);
    this.pb = new Int32Array(n).fill(-1); this.ab = new Int32Array(n);
    this.pc = new Int32Array(n).fill(-1); this.ac = new Int32Array(n);
    this.depth = new Uint16Array(n);
  }
  /**
   * Builds the chain for one orbit, choosing its base: x is the orbit's first
   * site, y and z the first sites the A and B trees reach (other early tree
   * sites are tried if a stabilizer tree is not transitive). Exhaustive search
   * decides transitivity; an orbit with no transitive base is an error.
   */
  ensureOrbit(orbit: number, tries = 64): [number, number, number] {
    const known = this.base.get(orbit); if (known) return known;
    const sites = this.o.orbits[orbit]!; const m = sites.length;
    const reset = (parent: Int32Array) => { for (const s of sites) parent[s] = -1; };
    for (let i = 0; i < Math.min(tries, m); i++) {
      reset(this.pa); const x = sites[i]!;
      const A = geoSiteTree(this.g, this.inc, x, [], this.pa, this.aa, this.depth); this.visited += A.reached;
      if (A.reached !== m) throw new Error(`Orbit ${orbit} is not connected`);
      for (let j = 1; j < Math.min(tries, m); j++) {
        reset(this.pb); const y = A.sites[j]!;
        const B = geoSiteTree(this.g, this.inc, y, [x], this.pb, this.ab, this.depth); this.visited += B.reached;
        if (B.reached !== m - 1) continue;
        for (let k = 1; k < Math.min(tries, m - 1); k++) {
          reset(this.pc); const z = B.sites[k]!;
          const C = geoSiteTree(this.g, this.inc, z, [x, y], this.pc, this.ac, this.depth); this.visited += C.reached;
          if (C.reached !== m - 2) continue;
          this.base.set(orbit, [x, y, z]); return [x, y, z];
        }
      }
    }
    throw new Error(`Orbit ${orbit}: no transitive stabilizer chain base among the first ${tries} candidates`);
  }
  private path(parent: Int32Array, atom: Int32Array, s: number): number[] {
    const out: number[] = [];
    while (parent[s] !== s) { out.push(atom[s]!); s = parent[s]!; }
    return out.reverse();
  }
  /** Word W (applied left to right) with W(x)=a, W(y)=b and, when c is given, W(z)=c. */
  transport(orbit: number, a: number, b: number, c?: number): number[] {
    const u = this.path(this.pa, this.aa, a);
    const uInverse = geoInverseWord(u);
    const b1 = trace(this.g, uInverse, b), c1 = c === undefined ? -1 : trace(this.g, uInverse, c);
    const v = this.path(this.pb, this.ab, b1);
    if (c === undefined) return [...v, ...u];
    const c2 = trace(this.g, geoInverseWord(v), c1);
    const q = this.path(this.pc, this.ac, c2);
    void orbit;
    return [...q, ...v, ...u];
  }
}

/** The orbit's pure 3-cycle conjugated onto its chain base: x -> y -> z. */
export const rebasedCycle = (g: GeoGroup, chain: GeoChain, orbit: number, tool: number[]): number[] => {
  const action = geoActionOver(g, tool, new Set(Array.from(tool, (a) => [...geoSites(g, (a / 3) | 0)]).flat()));
  const tx = [...action.keys()][0]!; const ty = action.get(tx)![0]; const tz = action.get(ty)![0];
  const [x, y, z] = chain.ensureOrbit(orbit);
  const w = chain.transport(orbit, tx, ty, tz);
  const based = [...w, ...tool, ...geoInverseWord(w)];
  const check = geoActionOver(g, based, [x, y, z]);
  if (check.get(x)?.[0] !== y || check.get(y)?.[0] !== z || check.get(z)?.[0] !== x) throw new Error('Rebased cycle does not act on the chain base');
  return based;
};

const trace = (g: GeoGroup, word: ArrayLike<number>, s: number): number => {
  for (let i = 0; i < word.length; i++) { const a = word[i]!; const t = (a / 3) | 0; if (geoContains(g, t, s)) s = geoDest(g, t, a - 3 * t, s); }
  return s;
};

export interface GeoReductionResult { atoms: Int32Array; placements: number; twists: number; normalization: number; selectedEntries: number }

/**
 * Complete constructive reduction for a GeoGroup whose certificate holds
 * (docs/proofs/inner-square-level5.md): normalise Psi with the basis SLP,
 * place every orbit by conjugated pure 3-cycles transported along the
 * stabilizer chain, clear orientations with transported two-site twists and
 * the D4 commutator, then replay every emitted atom from the input.
 */
export const reduceGeoState = (
  g: GeoGroup, o: GeoOrbits, sig: GeoSignature, chain: GeoChain, tools: GeoToolData,
  input: { siteOf: Int32Array; rotation: Uint8Array }, progress?: (message: string) => void,
): GeoReductionResult => {
  const t0 = performance.now(); const at = () => `${Math.round(performance.now() - t0)} ms`;
  const siteOf = input.siteOf.slice(), rotation = input.rotation.slice();
  const pieceAt = new Int32Array(g.N); siteOf.forEach((s, p) => { pieceAt[s] = p; });
  let emitted = new Int32Array(1 << 16); let length = 0;
  const push = (a: number): void => {
    if (length) {
      const prev = emitted[length - 1]!; const t = (a / 3) | 0;
      if (((prev / 3) | 0) === t) {
        // Merge consecutive turns of one target; quarter-turn sums stay legal.
        const quarter = (k: number) => k === 0 ? 1 : k === 1 ? 3 : 2;
        const sum = (quarter(prev - 3 * t) + quarter(a - 3 * t)) % 4; length--;
        if (sum) {
          const k = sum === 1 ? 0 : sum === 3 ? 1 : 2;
          if (!((g.mask[t]! >> k) & 1)) throw new Error('Merged turn is not a legal atom');
          push(3 * t + k);
        }
        return;
      }
    }
    if (length === emitted.length) { const next = new Int32Array(emitted.length * 2); next.set(emitted); emitted = next; }
    emitted[length++] = a;
  };
  const rawApply = (word: Iterable<number>): void => {
    for (const a of word) {
      const t = (a / 3) | 0, k = a - 3 * t, rot = atomRot(g, a); const sites = geoSites(g, t);
      const pieces = Array.from(sites, (s) => pieceAt[s]!);
      sites.forEach((s, i) => { const d = geoDest(g, t, k, s); const p = pieces[i]!; pieceAt[d] = p; siteOf[p] = d; rotation[p] = rotMul[rot]![rotation[p]!]!; });
      push(a);
    }
  };
  const netApply = (word: number[], support: number[]): GeoAction => {
    const action = geoActionOver(g, word, support);
    const pieces = [...action.keys()].map((s) => pieceAt[s]!); let i = 0;
    for (const [, [to, r]] of action) { const p = pieces[i++]!; siteOf[p] = to; rotation[p] = rotMul[r]![rotation[p]!]!; pieceAt[to] = p; }
    for (const a of word) push(a);
    return action;
  };

  const signature = sig.stateSignature(siteOf, rotation);
  if (signature.three.size) throw new Error('Unreachable C3 twist sum');
  rawApply(expandCombination(sig.reduce(signature.four)));
  const normalization = length;
  const after = sig.stateSignature(siteOf, rotation);
  if (after.four.size || after.three.size) throw new Error('Joint normalization failed');
  progress?.(`Normalized joint signatures in ${normalization} atoms (${at()})`);

  let placements = 0, twists = 0;
  for (let oi = 0; oi < o.orbits.length; oi++) {
    const sites = o.orbits[oi]!;
    if (sites.every((s) => pieceAt[s] === s)) continue;
    const tool = tools.cycles.get(oi); if (!tool) throw new Error(`No certified cycle on orbit ${oi}`);
    const based = rebasedCycle(g, chain, oi, tool);
    const place = (a: number, b: number, c: number): void => {
      const w = chain.transport(oi, a, b, c);
      const word = [...geoInverseWord(w), ...based, ...w];
      const net = netApply(word, [a, b, c]);
      if (net.get(a)?.[0] !== b || net.get(b)?.[0] !== c || net.get(c)?.[0] !== a) throw new Error('Three-cycle placement mismatch');
      placements++;
    };
    // Placements only move unsolved sites, so every site before `start` stays
    // solved and a forward cursor finds 2-cycle partners in amortised O(m).
    let cursor = 0;
    for (let i = 0; i < sites.length; i++) {
      const start = sites[i]!;
      // Each step puts at least one piece home and keeps the permutation even.
      while (pieceAt[start] !== start) {
        const b = pieceAt[start]!, c = pieceAt[b]!;
        if (c !== start) place(start, b, c);
        else {
          // A 2-cycle: pair it with another unsolved site of the orbit.
          cursor = Math.max(cursor, i + 1);
          while (cursor < sites.length && pieceAt[sites[cursor]!] === sites[cursor]) cursor++;
          let j = cursor;
          while (j < sites.length && (pieceAt[sites[j]!] === sites[j] || sites[j] === b)) j++;
          if (j === sites.length) throw new Error('Odd residual permutation');
          place(start, b, sites[j]!);
        }
      }
    }
    if (sites.length > 10000) progress?.(`Placed orbit ${oi} (${sites.length} sites), ${placements} placements, ${length} atoms (${at()})`);
  }
  for (let s = 0; s < g.N; s++) if (siteOf[s] !== s) throw new Error('Position completion failed');
  progress?.(`Positions complete: ${placements} placements, ${length} atoms (${at()})`);

  for (let oi = 0; oi < o.orbits.length; oi++) {
    const sites = o.orbits[oi]!, order = o.freedom[oi]!.length;
    if (sites.every((s) => rotation[s] === 0)) continue;
    if (order === 1) throw new Error('Impossible orientation-determined residue');
    const kinds = order === 3 ? ['C3'] : order === 4 ? ['C4'] : ['C4', 'flip'];
    // Pair twisters are re-based on (x, y) of this orbit's chain once.
    const rebased = new Map<string, number[]>();
    for (const kind of kinds) {
      const word = tools.twisters.get(oi)?.get(kind); if (!word) throw new Error(`Missing ${kind} pair on orbit ${oi}`);
      const support = [...geoActionOver(g, word, new Set(Array.from(word, (a) => [...geoSites(g, (a / 3) | 0)]).flat())).keys()];
      const [x, y] = chain.ensureOrbit(oi);
      const w0 = chain.transport(oi, support[0]!, support[1]!);
      // w0 maps (x, y) to the twister support; conjugating brings the twist to (x, y).
      rebased.set(kind, [...w0, ...word, ...geoInverseWord(w0)]);
      const check = geoActionOver(g, rebased.get(kind)!, [x, y]);
      if (check.size !== 2 || [...check].some(([s, [t]]) => s !== t)) throw new Error('Rebased twister is not a two-site twist on the base pair');
    }
    const pairWord = (kind: string, first: number, second: number): number[] => {
      const w = chain.transport(oi, first, second);
      return [...geoInverseWord(w), ...rebased.get(kind)!, ...w];
    };
    const anchor = sites[sites.length - 1]!;
    for (const site of sites) {
      if (site === anchor || !rotation[site]) continue;
      const words = kinds.map((k) => pairWord(k, site, anchor));
      const deltas = words.map((w) => geoActionOver(g, w, [site]).get(site)?.[1] ?? 0);
      // Breadth-first search over the local rotations the generators reach.
      const start = rotation[site]!; const links = new Map<number, { previous: number; generator: number }>([[start, { previous: -1, generator: -1 }]]);
      const queue = [start];
      for (let head = 0; head < queue.length && !links.has(0); head++) for (let gi = 0; gi < deltas.length; gi++) {
        const r = rotMul[deltas[gi]!]![queue[head]!]!; if (links.has(r)) continue; links.set(r, { previous: queue[head]!, generator: gi }); queue.push(r);
      }
      if (!links.has(0)) throw new Error('Pair generators do not generate residual holonomy');
      const path: number[] = []; let r = 0; while (r !== start) { const link = links.get(r)!; path.push(link.generator); r = link.previous; } path.reverse();
      for (const gi of path) { netApply(words[gi]!, [site, anchor]); twists++; }
      if (rotation[site]) throw new Error('Pair orientation step did not clear the site');
    }
    if (rotation[anchor]) {
      if (order !== 8) throw new Error('Non-zero abelian orientation residue');
      const R = pairWord('C4', anchor, sites[0]!), F = pairWord('flip', anchor, sites[1]!);
      netApply([...R, ...F, ...geoInverseWord(R), ...geoInverseWord(F)], [anchor, sites[0]!, sites[1]!]);
      if (rotation[anchor] || rotation[sites[0]!] || rotation[sites[1]!]) throw new Error('D4 commutator completion failed');
    }
  }
  for (let s = 0; s < g.N; s++) if (rotation[s] || siteOf[s] !== s) throw new Error('Residual state is not solved');

  progress?.(`Orientations complete: ${twists} twists, ${length} atoms (${at()})`);
  // Independent raw replay of every emitted atom over its whole selection.
  const atoms = emitted.slice(0, length);
  const rs = input.siteOf.slice(), rr = input.rotation.slice(); const rp = new Int32Array(g.N); rs.forEach((s, p) => { rp[s] = p; });
  const selectedEntries = replayGeoAtoms(g, atoms, rs, rr, rp, (i) => progress?.(`Raw replay ${i}/${atoms.length} atoms (${at()})`));
  for (let p = 0; p < g.N; p++) if (rs[p] !== p || rr[p]) throw new Error('Independent replay failed');
  progress?.(`Independent replay verified ${selectedEntries} selected-cell updates (${at()})`);
  void inverseGeoAtom; void rotInv;
  return { atoms, placements, twists, normalization, selectedEntries };
};
