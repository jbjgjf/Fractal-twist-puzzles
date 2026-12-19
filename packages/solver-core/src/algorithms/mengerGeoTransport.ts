import { KIND_FRAME, geoContains, geoDest, geoSites, type GeoGroup } from './mengerGeoGroup';
import { recordSearch } from '../searchMetrics';

/** Site -> containing non-frame targets (CSR), plus the 3*scales frames of a site. */
export interface GeoIncidence { off: Int32Array; tgt: Int32Array; frameBase: Int32Array; scales: number[] }
export const geoIncidence = (g: GeoGroup): GeoIncidence => {
  const count = new Int32Array(g.N + 1);
  for (let t = 0; t < g.T; t++) if (g.kind[t] !== KIND_FRAME) for (const s of geoSites(g, t)) count[s + 1]!++;
  for (let s = 0; s < g.N; s++) count[s + 1]! += count[s]!;
  const tgt = new Int32Array(count[g.N]!); const fill = count.slice(0, g.N);
  for (let t = 0; t < g.T; t++) if (g.kind[t] !== KIND_FRAME) for (const s of geoSites(g, t)) tgt[fill[s]!++] = t;
  // Frames are generated scale-major, then axis, then group index.
  const scales: number[] = []; for (let s = 1; s <= g.S / 3; s *= 3) scales.push(s);
  const frameBase = new Int32Array(scales.length * 3); let base = 0;
  scales.forEach((scale, i) => { for (let a = 0; a < 3; a++) { frameBase[i * 3 + a] = base; base += g.S / scale; } });
  return { off: count, tgt, frameBase, scales };
};
/**
 * Calls fn(target) for every target selecting site s: local targets first,
 * then frames from the thinnest scale up, so breadth-first trees break depth
 * ties toward atoms with small selections (cheaper replay).
 */
export const forTargetsAt = (g: GeoGroup, inc: GeoIncidence, s: number, fn: (t: number) => void): void => {
  for (let i = inc.off[s]!; i < inc.off[s + 1]!; i++) fn(inc.tgt[i]!);
  const c0 = g.x[s]! + g.E, c1 = g.y[s]! + g.E, c2 = g.z[s]! + g.E;
  for (let i = 0; i < inc.scales.length; i++) {
    const scale = inc.scales[i]!;
    fn(inc.frameBase[i * 3]! + Math.floor(c0 / scale)); fn(inc.frameBase[i * 3 + 1]! + Math.floor(c1 / scale)); fn(inc.frameBase[i * 3 + 2]! + Math.floor(c2 / scale));
  }
};

/** Whether atom (t, k) leaves every site of `fixed` in place (orientation may change). */
export const atomFixes = (g: GeoGroup, t: number, k: number, fixed: ArrayLike<number>): boolean => {
  for (let i = 0; i < fixed.length; i++) { const f = fixed[i]!; if (geoContains(g, t, f) && geoDest(g, t, k, f) !== f) return false; }
  return true;
};

/**
 * Cost of an atom in the transport trees: one move plus its selection size in
 * units of `GEO_COST_UNIT` cells, so paths trade a few extra moves for much
 * cheaper replays. Any positive weights give exhaustive, complete trees.
 */
export let GEO_COST_UNIT = 8192;
export const setGeoCostUnit = (unit: number): void => { GEO_COST_UNIT = unit; };

/**
 * Cheapest-path (Dijkstra) single-site tree on one orbit rooted at `root`,
 * using every legal atom that fixes each site of `fixed`. Trees are written
 * into shared per-site arrays (orbits are disjoint); unreached sites keep
 * parent -1. Exhaustive: every site reachable through such atoms is reached.
 */
export const geoSiteTree = (
  g: GeoGroup, inc: GeoIncidence, root: number, fixed: readonly number[],
  parent: Int32Array, atom: Int32Array, depth: Uint16Array,
): { reached: number; maxDepth: number; sites: number[] } => {
  // Binary heap of (cost, site); stale entries are skipped on pop.
  const heapCost: number[] = [], heapSite: number[] = [];
  const cost = new Map<number, number>();
  const push = (c: number, s: number): void => {
    let i = heapCost.length; heapCost.push(c); heapSite.push(s);
    while (i > 0) { const p = (i - 1) >> 1; if (heapCost[p]! <= c) break; heapCost[i] = heapCost[p]!; heapSite[i] = heapSite[p]!; i = p; }
    heapCost[i] = c; heapSite[i] = s;
  };
  const pop = (): [number, number] => {
    const c = heapCost[0]!, s = heapSite[0]!; const lc = heapCost.pop()!, ls = heapSite.pop()!;
    if (heapCost.length) {
      let i = 0; const n = heapCost.length;
      while (true) { let m = 2 * i + 1; if (m >= n) break; if (m + 1 < n && heapCost[m + 1]! < heapCost[m]!) m++; if (heapCost[m]! >= lc) break; heapCost[i] = heapCost[m]!; heapSite[i] = heapSite[m]!; i = m; }
      heapCost[i] = lc; heapSite[i] = ls;
    }
    return [c, s];
  };
  const done = new Set<number>(); const order: number[] = [];
  parent[root] = root; atom[root] = -1; depth[root] = 0; cost.set(root, 0); push(0, root);
  let maxDepth = 0; let relaxations = 0;
  while (heapCost.length) {
    const [c, s] = pop();
    if (done.has(s) || c > cost.get(s)!) continue;
    done.add(s); order.push(s); maxDepth = Math.max(maxDepth, depth[s]!);
    forTargetsAt(g, inc, s, (t) => {
      const w = 1 + g.len[t]! / GEO_COST_UNIT;
      for (let k = 0; k < 3; k++) {
        if (!((g.mask[t]! >> k) & 1)) continue;
        relaxations++;
        const d = geoDest(g, t, k, s);
        if (done.has(d)) continue;
        const nc = c + w; const old = cost.get(d);
        if (old !== undefined && old <= nc) continue;
        if (fixed.length && !atomFixes(g, t, k, fixed)) continue;
        cost.set(d, nc); parent[d] = s; atom[d] = 3 * t + k; depth[d] = depth[s]! + 1; push(nc, d);
      }
    });
  }
  recordSearch(order.length, relaxations);
  return { reached: order.length, maxDepth, sites: order };
};
