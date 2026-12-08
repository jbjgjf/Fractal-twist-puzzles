import { createPuzzleConfig, generateRotationFrames } from '@menger/engine';
import { rotations, rotMul, rotInv, ROT_ID } from './mengerSparseGroup';

/**
 * Typed-array move group for levels where `SparseGroup`'s per-atom Maps do not
 * fit (Level 5: 3.2M cells, 2.0M legal atoms, ~1.7e8 selected-cell entries).
 * A target is stored geometrically (axis, doubled pivot, selected sites); an
 * atom is (target, angle) and its destination is the exact integer rotation of
 * the doubled offset, so no per-atom map is materialised. Site order, target
 * order and atom ids match `createSparseGroup`, which the level 3/4 audit
 * checks entry for entry.
 */
export const KIND_FRAME = 0, KIND_BLOCK = 1, KIND_SLAB = 2, KIND_RING = 3;
export const ANGLES = [90, -90, 180] as const;
/** Ring catalog in either the explicit (levels 3-4) or radial (level 5) encoding. */
export type RingCatalog =
  | { encoding?: undefined; profiles: Array<{ targets: Array<{ pivot: number[]; cells: number[][]; angles: number[] }> }> }
  | { encoding: 'radial-rings'; profiles: Array<{ targets: Array<{ pivot: number[]; rings: number[][]; n: number; side: number; angles: number[] }> }> };

export interface GeoGroup {
  level: number; S: number; E: number; N: number;
  x: Int16Array; y: Int16Array; z: Int16Array;
  lattice: Int32Array;
  T: number;
  kind: Uint8Array; axis: Uint8Array; mask: Uint8Array;
  /** Doubled pivot, 3 per target. */
  P: Int32Array;
  /** Frames index `axisOrder[axis]`; all other targets index `sel`, sorted ascending. */
  start: Int32Array; len: Int32Array;
  /** Axial coordinate range of each target's selection. */
  lo: Int16Array; hi: Int16Array;
  sel: Int32Array; axisOrder: Int32Array[];
  ids: string[];
  /** Number of legal atoms. */
  atoms: number;
}

const perp = [[1, 2], [2, 0], [0, 1]] as const;
const quarterBasis = [[1, 0, 0, 0, 0, -1, 0, 1, 0], [0, 0, 1, 0, 1, 0, -1, 0, 0], [0, -1, 0, 1, 0, 0, 0, 0, 1]];
const rotationIndex = new Map(rotations.map((r, i) => [r.join(','), i]));
/** Rotation index of atom angle k (0: +90, 1: -90, 2: 180) about each axis. */
export const ATOM_ROT: number[] = [0, 1, 2].flatMap((axis) => {
  const plus = rotationIndex.get(quarterBasis[axis]!.join(','))!;
  return [plus, rotInv[plus]!, rotMul[plus]![plus]!];
});
export const ATOM_MAT = ATOM_ROT.map((r) => Int32Array.from(rotations[r]!));

export const siteOfPosition = (g: GeoGroup, px: number, py: number, pz: number): number =>
  px < -g.E || px > g.E || py < -g.E || py > g.E || pz < -g.E || pz > g.E ? -1 : g.lattice[((px + g.E) * g.S + py + g.E) * g.S + pz + g.E]!;

/** Destination of site s under atom angle k of target t (s must be selected). */
export const geoDest = (g: GeoGroup, t: number, k: number, s: number): number => {
  const m = ATOM_MAT[g.axis[t]! * 3 + k]!;
  const P0 = g.P[3 * t]!, P1 = g.P[3 * t + 1]!, P2 = g.P[3 * t + 2]!;
  const X = 2 * g.x[s]! - P0, Y = 2 * g.y[s]! - P1, Z = 2 * g.z[s]! - P2;
  return siteOfPosition(g, (m[0]! * X + m[1]! * Y + m[2]! * Z + P0) / 2, (m[3]! * X + m[4]! * Y + m[5]! * Z + P1) / 2, (m[6]! * X + m[7]! * Y + m[8]! * Z + P2) / 2);
};
/** Whether target t selects site s (frames by layer range, others by binary search). */
export const geoContains = (g: GeoGroup, t: number, s: number): boolean => {
  const a = g.axis[t]!; const c = a === 0 ? g.x[s]! : a === 1 ? g.y[s]! : g.z[s]!;
  if (c < g.lo[t]! || c > g.hi[t]!) return false;
  if (g.kind[t] === KIND_FRAME) return true;
  let l = g.start[t]!, h = l + g.len[t]! - 1;
  while (l <= h) { const m = (l + h) >> 1; const v = g.sel[m]!; if (v === s) return true; if (v < s) l = m + 1; else h = m - 1; }
  return false;
};
/** Position of s under atom a (identity when unselected). */
export const geoApply = (g: GeoGroup, a: number, s: number): number => {
  const t = Math.floor(a / 3); return geoContains(g, t, s) ? geoDest(g, t, a % 3, s) : s;
};
export const geoSites = (g: GeoGroup, t: number): Int32Array =>
  (g.kind[t] === KIND_FRAME ? g.axisOrder[g.axis[t]!]! : g.sel).subarray(g.start[t]!, g.start[t]! + g.len[t]!);
export const atomRot = (g: GeoGroup, a: number): number => ATOM_ROT[g.axis[Math.floor(a / 3)]! * 3 + (a % 3)]!;
export const atomLegal = (g: GeoGroup, a: number): boolean => ((g.mask[Math.floor(a / 3)]! >> (a % 3)) & 1) === 1;
export const inverseGeoAtom = (a: number): number => a % 3 === 2 ? a : a % 3 === 0 ? a + 1 : a - 1;
export const geoAtomId = (g: GeoGroup, a: number): string => {
  const t = Math.floor(a / 3);
  return `${g.kind[t] === KIND_FRAME ? 'f' : 'e'}:${g.ids[t]}:${ANGLES[a % 3]}`;
};

const radialBounds = (X: number, Y: number): [number, number] => {
  const x = Math.abs(X), y = Math.abs(Y);
  return [Math.max(x - 1, 0) ** 2 + Math.max(y - 1, 0) ** 2, (x + 1) ** 2 + (y + 1) ** 2];
};

/**
 * Exact legality of a box body (block or slab) turning about its own centre:
 * every layer's moving cells form whole quarter-turn orbits, so by the radial
 * lemma the sweep meets a stationary same-layer cell iff their open radial
 * intervals overlap. Bodies are symmetric, so all three angles share the verdict.
 */
const boxBodyLegal = (occ: Uint8Array, S: number, E: number, axis: number, c: number[], w: number, lo: number, hi: number): boolean => {
  const [iu, iv] = perp[axis]!;
  const hw = (w - 1) / 2; const reach = Math.ceil(w / Math.SQRT2) + 1;
  const at = (p: number[]): boolean => p.every((v) => v >= -E && v <= E) && occ[((p[0]! + E) * S + p[1]! + E) * S + p[2]! + E] === 1;
  const p = [0, 0, 0];
  for (let layer = lo; layer <= hi; layer++) {
    p[axis] = layer;
    const moving: Array<[number, number]> = [];
    for (let du = -hw; du <= hw; du++) for (let dv = -hw; dv <= hw; dv++) {
      p[iu] = c[iu]! + du; p[iv] = c[iv]! + dv;
      if (at(p)) moving.push(radialBounds(2 * du, 2 * dv));
    }
    if (!moving.length) continue;
    moving.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const [a, b] of moving) { const last = merged.at(-1); if (last && a < last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]); }
    for (let du = -reach; du <= reach; du++) for (let dv = -reach; dv <= reach; dv++) {
      if (Math.abs(du) <= hw && Math.abs(dv) <= hw) continue;
      p[iu] = c[iu]! + du; p[iv] = c[iv]! + dv;
      if (!at(p)) continue;
      const [a, b] = radialBounds(2 * du, 2 * dv);
      if (merged.some(([l, h]) => a < h && l < b)) return false;
    }
  }
  return true;
};

const childSlots = (() => {
  const slots: Array<{ digits: number[]; axis: number }> = [];
  for (const x of [0, 1, 2]) for (const y of [0, 1, 2]) for (const z of [0, 1, 2]) {
    const digits = [x, y, z];
    const middle = digits.filter((d) => d === 1).length;
    if (middle !== 1) continue;
    slots.push({ digits, axis: digits.indexOf(1) });
  }
  return slots;
})();

/** Explicit in-plane cells of every profile target of a ring catalog. */
const profileCells = (level: number, catalog: RingCatalog, pattern: number, layer: number, occ: Uint8Array): Array<Array<[number, number]>> => {
  const S = 3 ** level, E = (S - 1) / 2;
  const profile = catalog.profiles[pattern]!;
  if (catalog.encoding !== 'radial-rings') return (profile.targets as Array<{ cells: number[][] }>).map((t) => t.cells.map((c) => [c[0]!, c[1]!] as [number, number]));
  return (profile.targets as Array<{ pivot: number[]; rings: number[][]; n: number; side: number }>).map((t) => {
    const PU = 2 * t.pivot[0]!, PV = 2 * t.pivot[1]!, half = t.side - 1;
    const cells: Array<[number, number]> = [];
    for (let u = Math.ceil((PU - half) / 2); u <= Math.floor((PU + half) / 2); u++) for (let v = Math.ceil((PV - half) / 2); v <= Math.floor((PV + half) / 2); v++) {
      if (!occ[((layer + E) * S + u + E) * S + v + E]) continue;
      const [a, b] = radialBounds(2 * u - PU, 2 * v - PV);
      if (t.rings.some(([l, h]) => a >= l! && b <= h!)) cells.push([u, v]);
    }
    if (cells.length !== t.n) throw new Error('Radial ring target expands to a different cell count');
    return cells;
  });
};

export const buildGeoGroup = (level: number, system: 'standard' | 'inner-square', catalog?: RingCatalog, progress?: (message: string) => void): GeoGroup => {
  const config = createPuzzleConfig(level);
  const S = config.gridSize, E = config.extent;
  const lattice = new Int32Array(S * S * S).fill(-1);
  const occ = new Uint8Array(S * S * S);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  // A cell is removed iff at some ternary digit two of its coordinates are middle (1) digits.
  const middle = Int32Array.from(config.coordinates, (c) => { let v = c + E, m = 0; for (let d = 0; d < level; d++) { if (v % 3 === 1) m |= 1 << d; v = Math.floor(v / 3); } return m; });
  for (const px of config.coordinates) for (const py of config.coordinates) for (const pz of config.coordinates) {
    const mx = middle[px + E]!, my = middle[py + E]!, mz = middle[pz + E]!;
    if ((mx & my) | (my & mz) | (mx & mz)) continue;
    const key = ((px + E) * S + py + E) * S + pz + E;
    lattice[key] = xs.length; occ[key] = 1; xs.push(px); ys.push(py); zs.push(pz);
  }
  const N = xs.length;
  if (N !== 20 ** level) throw new Error(`Expected ${20 ** level} sites, got ${N}`);
  const x = Int16Array.from(xs), y = Int16Array.from(ys), z = Int16Array.from(zs);
  const coord = [x, y, z];
  // Sites ordered by each axis coordinate: a frame is one contiguous range.
  const axisOrder: Int32Array[] = []; const axisStart: Int32Array[] = [];
  for (let a = 0; a < 3; a++) {
    const counts = new Int32Array(S + 1);
    for (let s = 0; s < N; s++) counts[coord[a]![s]! + E + 1]!++;
    for (let i = 0; i < S; i++) counts[i + 1]! += counts[i]!;
    const order = new Int32Array(N); const fill = counts.slice();
    for (let s = 0; s < N; s++) order[fill[coord[a]![s]! + E]!++] = s;
    axisOrder.push(order); axisStart.push(counts);
  }
  const kind: number[] = [], axisOf: number[] = [], mask: number[] = [], P: number[] = [], start: number[] = [], len: number[] = [], ids: string[] = [];
  const axialLo: number[] = [], axialHi: number[] = [];
  const selParts: Int32Array[] = []; let selLength = 0;
  const pushSelected = (sites: Int32Array): void => { start.push(selLength); len.push(sites.length); selParts.push(sites); selLength += sites.length; };
  for (const frame of generateRotationFrames(level)) {
    const a = frame.axis.findIndex((v) => v !== 0);
    const lo = frame.layer - (frame.scale - 1) / 2, hi = frame.layer + (frame.scale - 1) / 2;
    const pivot = [0, 0, 0]; pivot[a] = 2 * frame.layer;
    // A frame owns whole layers: nothing stationary shares its planes.
    kind.push(KIND_FRAME); axisOf.push(a); mask.push(7); P.push(...pivot); ids.push(frame.id); axialLo.push(lo); axialHi.push(hi);
    start.push(axisStart[a]![lo + E]!); len.push(axisStart[a]![hi + E + 1]! - axisStart[a]![lo + E]!);
  }
  progress?.(`L${level}: ${kind.length} frames`);
  // Same traversal and ids as generateExtensionTurnTargets; only legal bodies are kept.
  const boxSites = (min: number[], size: number[]): Int32Array => {
    const out: number[] = [];
    for (let px = min[0]!; px < min[0]! + size[0]!; px++) for (let py = min[1]!; py < min[1]! + size[1]!; py++) for (let pz = min[2]!; pz < min[2]! + size[2]!; pz++) {
      const s = lattice[(px * S + py) * S + pz]!; if (s >= 0) out.push(s);
    }
    return Int32Array.from(out);
  };
  let extensionCandidates = 0;
  const visit = (parentMin: number[], parentScale: number, path: string[]): void => {
    if (parentScale < 3) return;
    const childScale = parentScale / 3;
    const depth = level - Math.round(Math.log(childScale) / Math.log(3));
    for (const slot of childSlots) {
      const childMin = parentMin.map((v, i) => v + slot.digits[i]! * childScale);
      const centre = childMin.map((v) => v + (childScale - 1) / 2 - E);
      const slotKey = slot.digits.join(''); const pathKey = path.join('.') || 'root';
      extensionCandidates++;
      if (boxBodyLegal(occ, S, E, slot.axis, centre, childScale, centre[slot.axis]! - (childScale - 1) / 2, centre[slot.axis]! + (childScale - 1) / 2)) {
        kind.push(KIND_BLOCK); axisOf.push(slot.axis); mask.push(7); P.push(...centre.map((v) => 2 * v)); ids.push(`extension:d${depth}:p${pathKey}:s${slotKey}`);
        axialLo.push(centre[slot.axis]! - (childScale - 1) / 2); axialHi.push(centre[slot.axis]! + (childScale - 1) / 2);
        pushSelected(boxSites(childMin, [childScale, childScale, childScale]));
      }
      if (childScale >= 3) {
        const slabScale = childScale / 3;
        for (const slabIndex of [0, 1, 2]) {
          extensionCandidates++;
          const slabMin = [...childMin]; const slabSize = [childScale, childScale, childScale];
          slabMin[slot.axis] = childMin[slot.axis]! + slabIndex * slabScale; slabSize[slot.axis] = slabScale;
          const slabCentre = slabMin.map((v, i) => v + (slabSize[i]! - 1) / 2 - E);
          const lo = slabMin[slot.axis]! - E;
          if (!boxBodyLegal(occ, S, E, slot.axis, slabCentre, childScale, lo, lo + slabScale - 1)) continue;
          kind.push(KIND_SLAB); axisOf.push(slot.axis); mask.push(7); P.push(...slabCentre.map((v) => 2 * v)); axialLo.push(lo); axialHi.push(lo + slabScale - 1);
          ids.push(`extension-slab:d${`${depth + 0.5}`.replace('.', '_')}:p${pathKey}:s${slotKey}:l${slabIndex}`);
          pushSelected(boxSites(slabMin, slabSize));
        }
      }
    }
    for (const cx of [0, 1, 2]) for (const cy of [0, 1, 2]) for (const cz of [0, 1, 2]) {
      if ([cx, cy, cz].filter((d) => d === 1).length >= 2) continue;
      visit([parentMin[0]! + cx * childScale, parentMin[1]! + cy * childScale, parentMin[2]! + cz * childScale], childScale, [...path, `${cx}${cy}${cz}`]);
    }
  };
  visit([0, 0, 0], S, []);
  progress?.(`L${level}: ${kind.length} frame and legal extension targets of ${extensionCandidates} extension candidates`);
  if (system === 'inner-square' && level >= 3) {
    if (!catalog) throw new Error(`Level ${level} inner-square needs its ring catalog`);
    const byPattern = new Map<number, Array<Array<[number, number]>>>();
    for (const [axisName, a] of [['X', 0], ['Y', 1], ['Z', 2]] as const) {
      const [iu, iv] = perp[a]!;
      for (let layer = -E; layer <= E; layer++) {
        let digits = layer + E, pattern = 0;
        for (let d = 0; d < level; d++) { if (digits % 3 !== 1) pattern |= 1 << d; digits = Math.floor(digits / 3); }
        let cells = byPattern.get(pattern);
        if (!cells) {
          let canonical = 0; for (let d = 0; d < level; d++) if ((pattern >> d) & 1) canonical += 3 ** d;
          cells = profileCells(level, catalog, pattern, canonical, occ); byPattern.set(pattern, cells);
        }
        const targets = catalog.profiles[pattern]!.targets;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i]!; const p = [0, 0, 0];
          const out = new Int32Array(cells[i]!.length);
          cells[i]!.forEach(([u, v], j) => { p[a] = layer; p[iu] = u; p[iv] = v; out[j] = lattice[((p[0]! + E) * S + p[1]! + E) * S + p[2]! + E]!; });
          if (out.some((s) => s < 0)) throw new Error('Ring target selects an empty site');
          const pivot = [0, 0, 0]; pivot[a] = 2 * layer; pivot[iu] = 2 * t.pivot[0]!; pivot[iv] = 2 * t.pivot[1]!;
          kind.push(KIND_RING); axisOf.push(a); P.push(...pivot); ids.push(`ring:n${level}:${axisName}${layer}:i${i}`); axialLo.push(layer); axialHi.push(layer);
          out.sort();
          mask.push(t.angles.reduce((m, angle) => m | (1 << ANGLES.indexOf(angle as 90)), 0));
          pushSelected(out);
        }
      }
    }
    progress?.(`L${level}: ${kind.length} targets including inner-square rings`);
  } else if (system === 'inner-square' && level === 2) throw new Error('Level 2 rings keep their audited SparseGroup ids');
  const sel = new Int32Array(selLength); let offset = 0;
  for (const part of selParts) { sel.set(part, offset); offset += part.length; }
  const g: GeoGroup = {
    level, S, E, N, x, y, z, lattice, T: kind.length, kind: Uint8Array.from(kind), axis: Uint8Array.from(axisOf), mask: Uint8Array.from(mask),
    P: Int32Array.from(P), start: Int32Array.from(start), len: Int32Array.from(len), lo: Int16Array.from(axialLo), hi: Int16Array.from(axialHi), sel, axisOrder, ids, atoms: 0,
  };
  for (let t = 0; t < g.T; t++) for (let k = 0; k < 3; k++) if ((g.mask[t]! >> k) & 1) g.atoms++;
  return g;
};

export interface GeoOrbits {
  orbitOf: Int32Array;
  orbits: Int32Array[];
  /** Exact graph holonomy at each orbit's first site; `ref` transports to every site. */
  freedom: number[][];
  ref: Uint8Array;
}

/**
 * Orbits and point holonomy in one weighted union-find pass over the
 * generating atom of each target (quarter turn, else half turn). `ref[x]` is
 * the rotation accumulated along a generator path from the orbit base, and
 * the freedom group is generated by every loop ref[d]^-1 g ref[s] carried to
 * the base, exactly as in orientationFrames.
 */
export const geoOrbits = (g: GeoGroup, onlyKinds?: ReadonlySet<number>): GeoOrbits => {
  const parent = Int32Array.from({ length: g.N }, (_, i) => i);
  const pot = new Uint8Array(g.N); const size = new Int32Array(g.N).fill(1);
  const loops = new Uint32Array(g.N);
  const find = (s: number): number => {
    let r = s; while (parent[r] !== r) r = parent[r]!;
    // Compress: phi(s) = pot[s] * phi(parent(s)).
    const path: number[] = []; let c = s; while (c !== r) { path.push(c); c = parent[c]!; }
    for (let i = path.length - 2; i >= 0; i--) { const n = path[i]!; pot[n] = rotMul[pot[n]!]![pot[parent[n]!]!]!; parent[n] = r; }
    if (path.length) parent[path.at(-1)!] = r;
    return r;
  };
  const conjugateMask = (m: number, q: number): number => {
    let out = 0; const qi = rotInv[q]!;
    for (let e = 0; e < 24; e++) if ((m >> e) & 1) out |= 1 << rotMul[qi]![rotMul[e]![q]!]!;
    return out;
  };
  for (let t = 0; t < g.T; t++) {
    if (onlyKinds && !onlyKinds.has(g.kind[t]!)) continue;
    const k = (g.mask[t]! & 1) ? 0 : 2; if (!((g.mask[t]! >> k) & 1)) continue;
    const rot = ATOM_ROT[g.axis[t]! * 3 + k]!;
    for (const s of geoSites(g, t)) {
      const d = geoDest(g, t, k, s);
      const rs = find(s), rd = find(d);
      const fs = pot[s]!, fd = pot[d]!;
      if (rs === rd) { loops[rs]! |= 1 << rotMul[rotInv[fd]!]![rotMul[rot]![fs]!]!; continue; }
      // Attach the smaller root; potentials compose so that ref(d) = rot * ref(s).
      if (size[rs]! >= size[rd]!) {
        const q = rotMul[rotInv[fd]!]![rotMul[rot]![fs]!]!;
        parent[rd] = rs; pot[rd] = q; size[rs]! += size[rd]!; loops[rs]! |= conjugateMask(loops[rd]!, q);
      } else {
        const q = rotMul[rotInv[fs]!]![rotMul[rotInv[rot]!]![fd]!]!;
        parent[rs] = rd; pot[rs] = q; size[rd]! += size[rs]!; loops[rd]! |= conjugateMask(loops[rs]!, q);
      }
    }
  }
  const orbitOf = new Int32Array(g.N); const index = new Map<number, number>(); const members: number[][] = [];
  const ref = new Uint8Array(g.N);
  for (let s = 0; s < g.N; s++) { const r = find(s); ref[s] = s === r ? ROT_ID : pot[s]!; let o = index.get(r); if (o === undefined) { o = members.length; index.set(r, o); members.push([]); } orbitOf[s] = o; members[o]!.push(s); }
  // Re-base each orbit at its first site b: ref'(x) = ref(x) ref(b)^-1, loops conjugate by ref(b).
  const freedom: number[][] = [];
  for (const [r, o] of index) {
    const b = members[o]![0]!; const rb = ref[b]!;
    let generators = conjugateMask(loops[r]!, rotInv[rb]!);
    generators |= 1;
    const closure = [ROT_ID]; const seen = new Set(closure);
    for (let head = 0; head < closure.length; head++) for (let e = 0; e < 24; e++) if ((generators >> e) & 1) {
      const p = rotMul[e]![closure[head]!]!; if (!seen.has(p)) { seen.add(p); closure.push(p); }
    }
    freedom[o] = closure.sort((a, c) => a - c);
    for (const s of members[o]!) ref[s] = rotMul[ref[s]!]![rotInv[rb]!]!;
  }
  return { orbitOf, orbits: members.map((m) => Int32Array.from(m)), freedom, ref };
};

/**
 * Applies atoms to a placed state in place (piece p at siteOf[p] with
 * rotation[p], pieceAt the inverse), touching every selected site of every
 * atom. The rotation is inlined per atom: this is the hot loop of the
 * independent replay (tens of billions of selected-cell updates at Level 5).
 */
export const replayGeoAtoms = (
  g: GeoGroup, atoms: ArrayLike<number>, siteOf: Int32Array, rotation: Uint8Array, pieceAt: Int32Array,
  progress?: (done: number) => void,
): number => {
  const { E, S, lattice } = g; const xs = g.x, ys = g.y, zs = g.z;
  const scratch = new Int32Array(g.N); const dest = new Int32Array(g.N);
  let entries = 0;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]!; const t = (a / 3) | 0, k = a - 3 * t;
    const m = ATOM_MAT[g.axis[t]! * 3 + k]!; const mul = rotMul[ATOM_ROT[g.axis[t]! * 3 + k]!]!;
    const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!, m3 = m[3]!, m4 = m[4]!, m5 = m[5]!, m6 = m[6]!, m7 = m[7]!, m8 = m[8]!;
    const P0 = g.P[3 * t]!, P1 = g.P[3 * t + 1]!, P2 = g.P[3 * t + 2]!;
    const base = g.kind[t] === KIND_FRAME ? g.axisOrder[g.axis[t]!]! : g.sel;
    const from = g.start[t]!, n = g.len[t]!;
    for (let j = 0; j < n; j++) {
      const s = base[from + j]!;
      const X = 2 * xs[s]! - P0, Y = 2 * ys[s]! - P1, Z = 2 * zs[s]! - P2;
      const nx = ((m0 * X + m1 * Y + m2 * Z + P0) >> 1) + E, ny = ((m3 * X + m4 * Y + m5 * Z + P1) >> 1) + E, nz = ((m6 * X + m7 * Y + m8 * Z + P2) >> 1) + E;
      const d = nx < 0 || nx >= S || ny < 0 || ny >= S || nz < 0 || nz >= S ? -1 : lattice[(nx * S + ny) * S + nz]!;
      if (d < 0) throw new Error(`Atom ${a} leaves the occupied lattice`);
      scratch[j] = pieceAt[s]!; dest[j] = d;
    }
    for (let j = 0; j < n; j++) { const p = scratch[j]!, d = dest[j]!; pieceAt[d] = p; siteOf[p] = d; rotation[p] = mul[rotation[p]!]!; }
    entries += n;
    if (progress && i && i % 1000000 === 0) progress(i);
  }
  return entries;
};
