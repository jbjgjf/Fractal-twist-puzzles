/**
 * Exact radial enumeration of every legal single-layer square-envelope subset
 * rotation on one canonical plane profile.
 *
 * Doubled in-plane coordinates relative to the pivot make every cell centre an
 * integer (X, Y). The distances from the axis to the points of that unit cell
 * fill [sqrt(a)/2, sqrt(b)/2] with
 *
 *   a = max(|X|-1,0)^2 + max(|Y|-1,0)^2,   b = (|X|+1)^2 + (|Y|+1)^2.
 *
 * Radial-interval lemma (docs/proofs/inner-square-level5.md, Section A):
 * a union S of complete rotation orbits sweeps through the interior of a
 * stationary same-layer cell q iff the open interval (a_q, b_q) meets (a_m, b_m)
 * for some m in S. "If": the orbit of m (4 cells for a quarter turn, 2 for a
 * half turn) sweeps the full open annulus, and an open subset of int(q) lies
 * in it. "Only if": the exact annulus separation of exact-sweep-certificate.ts.
 * Hence the legal moving sets about a pivot are exactly the nonempty unions of
 * connected components of the open-interval overlap graph whose cells all have
 * complete rotation orbits. This replaces the quadratic per-orbit collision
 * oracle of enumerate.ts; levels 2-4 must reproduce that exhaustive audit.
 */
import { createPuzzleConfig, isMengerCell } from '../../../packages/engine/src/generateMenger';

export type RadialAngles = [90, -90, 180] | [180];
/** One radial component: every plane cell whose interval lies in [lo, hi]. */
export type Ring = [lo: number, hi: number];
export interface RadialTarget {
  /** In-plane pivot (u, v), integers or half-integers. */
  pivot: [number, number];
  rings: Ring[];
  /** Selected cell count and bounding-square side. */
  n: number;
  side: number;
  angles: RadialAngles;
}
export interface RadialProfile {
  level: number;
  pattern: number;
  layer: number;
  planeCells: number;
  pivots: number;
  components: number;
  movableComponents: number;
  maxUnionComponents: number;
  targets: RadialTarget[];
}

export const layerForPattern = (level: number, pattern: number): number => {
  let layer = 0;
  for (let d = 0; d < level; d++) if ((pattern >> d) & 1) layer += 3 ** d;
  return layer;
};

export const patternForLayer = (level: number, layer: number): number => {
  const extent = (3 ** level - 1) / 2;
  let digits = layer + extent; let pattern = 0;
  for (let d = 0; d < level; d++) { if (digits % 3 !== 1) pattern |= 1 << d; digits = Math.floor(digits / 3); }
  return pattern;
};

export const radialBounds = (X: number, Y: number): [number, number] => {
  const x = Math.abs(X), y = Math.abs(Y);
  return [Math.max(x - 1, 0) ** 2 + Math.max(y - 1, 0) ** 2, (x + 1) ** 2 + (y + 1) ** 2];
};

/** Plane occupancy of the canonical X-layer of a profile, indexed [(u+E)*S + v+E]. */
export const planeOccupancy = (level: number, layer: number): Uint8Array => {
  const config = createPuzzleConfig(level);
  const S = config.gridSize, E = config.extent;
  const occ = new Uint8Array(S * S);
  for (let u = -E; u <= E; u++) for (let v = -E; v <= E; v++) if (isMengerCell([layer, u, v], config)) occ[(u + E) * S + v + E] = 1;
  return occ;
};

const MAX_UNION_COMPONENTS = 20;

/**
 * Enumerates every legal target of the canonical X-layer of `pattern`.
 * Pivots run over a D4 fundamental domain; the plane occupancy is invariant
 * under u -> -u, v -> -v and u <-> v (only digit zero-ness matters), and the
 * radial criterion is invariant under the same isometries.
 */
export const enumerateRadialProfile = (level: number, pattern: number): RadialProfile => {
  const S = 3 ** level, E = (S - 1) / 2;
  const layer = layerForPattern(level, pattern);
  const occ = planeOccupancy(level, layer);
  const occupied = (u: number, v: number): boolean => u >= -E && u <= E && v >= -E && v <= E && occ[(u + E) * S + v + E] === 1;
  for (let u = -E; u <= E; u++) for (let v = -E; v <= E; v++) {
    const o = occupied(u, v);
    if (o !== occupied(-u, v) || o !== occupied(u, -v) || o !== occupied(v, u)) throw new Error('Plane profile is not D4-symmetric');
  }
  let planeCells = 0; for (const x of occ) planeCells += x;
  const found = new Map<string, RadialTarget>();
  let pivots = 0, components = 0, movableComponents = 0, maxUnionComponents = 0;
  const cap = planeCells;
  const keys = new Float64Array(cap);
  const cu = new Int32Array(cap), cv = new Int32Array(cap), ca = new Float64Array(cap), cb = new Float64Array(cap);
  // Doubled pivots P = 2*pivot. Fundamental domain 0 <= PV <= PU <= 2E.
  for (let PU = 0; PU <= 2 * E; PU++) for (let PV = PU % 2; PV <= PU; PV += 2) {
    pivots++;
    const pu = PU / 2, pv = PV / 2;
    // A cell closes under a half turn only if |X| <= 2(E-pu) and |Y| <= 2(E-pv),
    // so every closable cell has b <= bMax. Every cell outside the box
    // |u-pu|,|v-pv| <= reach has a >= (2 reach)^2 >= bMax: it cannot overlap a
    // component of closable cells, and a component reaching it already
    // contains a cell with b > bMax, i.e. a non-closable cell.
    const bMax = (2 * (E - pu) + 1) ** 2 + (2 * (E - pv) + 1) ** 2;
    const reach = Math.ceil(Math.sqrt(bMax) / 2);
    let k = 0;
    const uLo = Math.max(-E, Math.ceil(pu - reach)), uHi = Math.min(E, Math.floor(pu + reach));
    const vLo = Math.max(-E, Math.ceil(pv - reach)), vHi = Math.min(E, Math.floor(pv + reach));
    for (let u = uLo; u <= uHi; u++) {
      const row = (u + E) * S + E;
      for (let v = vLo; v <= vHi; v++) {
        if (!occ[row + v]) continue;
        const [a, b] = radialBounds(2 * u - PU, 2 * v - PV);
        cu[k] = u; cv[k] = v; ca[k] = a; cb[k] = b; keys[k] = a * 65536 + k; k++;
      }
    }
    const cutA = (2 * reach) ** 2;
    if (cutA < bMax) throw new Error('Materialised disc is too small');
    const order = keys.subarray(0, k).sort();
    let i = 0;
    const movable: Array<{ lo: number; hi: number; n: number; q: boolean; half: number[]; cells: number[] }> = [];
    while (i < k) {
      const first = order[i]! % 65536;
      let lo = ca[first]!, hi = cb[first]!;
      let q = true, h = true; let n = 0; let maxU = 0, maxV = 0; const members: number[] = [];
      for (; i < k; i++) {
        const c = order[i]! % 65536;
        if (ca[c]! >= hi) break;
        hi = Math.max(hi, cb[c]!); n++; members.push(c);
        const X = 2 * cu[c]! - PU, Y = 2 * cv[c]! - PV;
        maxU = Math.max(maxU, Math.abs(X)); maxV = Math.max(maxV, Math.abs(Y));
        if (h && !occupied((PU - X) / 2, (PV - Y) / 2)) h = false;
        if (q && !(occupied((PU - Y) / 2, (PV + X) / 2) && occupied((PU + Y) / 2, (PV - X) / 2) && occupied((PU - X) / 2, (PV - Y) / 2))) q = false;
      }
      components++;
      // A component touching the edge of the materialised disc may continue
      // outside it; it then contains a non-closable cell and is dead.
      const truncated = hi > cutA;
      if (truncated) { h = false; q = false; }
      if (!h) continue;
      movableComponents++;
      movable.push({ lo, hi, n, q, half: [maxU, maxV], cells: members });
    }
    if (movable.length > MAX_UNION_COMPONENTS) throw new Error(`Pivot ${pu},${pv}: ${movable.length} movable components exceed the union cap`);
    maxUnionComponents = Math.max(maxUnionComponents, movable.length);
    for (let mask = 1; mask < 1 << movable.length; mask++) {
      let q = true, n = 0, hu = 0, hv = 0; const rings: Ring[] = [];
      for (let j = 0; j < movable.length; j++) if ((mask >> j) & 1) {
        const c = movable[j]!; q &&= c.q; n += c.n; hu = Math.max(hu, c.half[0]!); hv = Math.max(hv, c.half[1]!); rings.push([c.lo, c.hi]);
      }
      // Quarter-turn unions are D4-invariant, hence square-centred. A half-turn
      // union is point-symmetric; it must still have a square envelope.
      if (!q && hu !== hv) continue;
      const side = Math.max(hu, hv) + 1;
      // Map back through the 8 plane isometries (doubled-coordinate pivots).
      for (const [su, sv, swap] of [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1]] as const) {
        const A = su * PU, B = sv * PV;
        const P: [number, number] = swap ? [B / 2, A / 2] : [A / 2, B / 2];
        const key = `${P[0]},${P[1]}|${rings.map((r) => r.join(':')).join(';')}`;
        if (!found.has(key)) found.set(key, { pivot: P, rings: rings.map((r) => [...r] as Ring), n, side, angles: q ? [90, -90, 180] : [180] });
      }
    }
  }
  const targets = [...found.values()].sort((x, y) => x.pivot[0] - y.pivot[0] || x.pivot[1] - y.pivot[1] || x.rings.length - y.rings.length
    || x.rings.map((r) => r.join(':')).join(';').localeCompare(y.rings.map((r) => r.join(':')).join(';')));
  return { level, pattern, layer, planeCells, pivots, components, movableComponents, maxUnionComponents, targets };
};

/** Expands a radial target back to its explicit in-plane cells. */
export const cellsOfRadialTarget = (level: number, occ: Uint8Array, t: RadialTarget): Array<[number, number]> => {
  const S = 3 ** level, E = (S - 1) / 2;
  const PU = 2 * t.pivot[0], PV = 2 * t.pivot[1];
  const half = t.side - 1; // doubled half-side
  const cells: Array<[number, number]> = [];
  const uLo = Math.max(-E, Math.ceil((PU - half) / 2)), uHi = Math.min(E, Math.floor((PU + half) / 2));
  const vLo = Math.max(-E, Math.ceil((PV - half) / 2)), vHi = Math.min(E, Math.floor((PV + half) / 2));
  for (let u = uLo; u <= uHi; u++) for (let v = vLo; v <= vHi; v++) {
    if (!occ[(u + E) * S + v + E]) continue;
    const [a, b] = radialBounds(2 * u - PU, 2 * v - PV);
    if (t.rings.some(([lo, hi]) => a >= lo && b <= hi)) cells.push([u, v]);
  }
  return cells;
};
