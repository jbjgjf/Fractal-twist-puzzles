/**
 * The Vicsek twist puzzle: a 3D Vicsek fractal (the recursive 3D cross) whose
 * cells turn in single-cell-thick layers.
 *
 * Rotation system
 * ---------------
 * - A layer is one cell thick and perpendicular to X, Y or Z. Level 1 has
 *   3 axes x 3 layers = 9 layers; Level n has 3 x 3^n.
 * - A turn target is a set of cells of ONE layer that is closed under the
 *   turn about an in-plane pivot, whose outline (bounding box) is a square
 *   centred on that pivot, and whose continuous rotation never overlaps a
 *   stationary cell of the same layer. Several targets may share a layer.
 * - Cells in other layers never collide (the layers are disjoint slabs).
 *
 * Targets are enumerated exactly as for the Menger cube's inner-square
 * catalog (research/square-rotation/model.ts): closed rotation orbits about
 * every integer and half-integer pivot, orbits blocked by cells that can
 * never move are dropped, the "moving A would hit B" implications are
 * condensed, and every closed union is a candidate. Collision is decided by
 * the engine's own `collisionAngleForPair`, the same continuous-sweep test the
 * Menger puzzle uses.
 *
 * Plane reduction: in balanced ternary a cell is in the fractal iff every
 * digit position has at most one non-zero coordinate digit. So inside a layer
 * the in-plane cells depend only on WHICH digits of the layer coordinate are
 * zero: 2^n plane profiles per level, shared by all three axes. Targets are
 * enumerated once per profile and mapped to every layer.
 *
 * Solved means what the player sees: every cube is painted alike (one colour
 * per world direction), so a state is solved when every exposed face shows
 * the colour of its direction, up to one rotation of the whole colour scheme
 * (turning all layers of an axis together only re-orients the puzzle). A
 * fully enclosed cell (the centre of every cross) is therefore solved in any
 * state.
 */
import { collisionAngleForPair } from '@menger/engine';

export type Vec3 = [number, number, number];
export type VicsekLevel = 1 | 2 | 3;
export type VicsekAngle = 90 | -90 | 180;
export type AxisIndex = 0 | 1 | 2;

export const vicsekLevels: readonly VicsekLevel[] = [1, 2, 3];
export const vicsekAngles: readonly VicsekAngle[] = [90, -90, 180];
export const axisNames = ['X', 'Y', 'Z'] as const;
/** In-plane coordinates of each axis, in the engine's order: +90° maps (u, v) to (−v, u). */
export const perpIndices: Record<AxisIndex, [number, number]> = { 0: [1, 2], 1: [2, 0], 2: [0, 1] };

// ---------- rotations ----------

/** A 3x3 integer rotation matrix, row-major. */
export type Matrix3 = readonly number[];
const mul = (a: Matrix3, b: Matrix3): number[] => {
  const out = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) out[3 * i + j] += a[3 * i + k]! * b[3 * k + j]!;
  return out;
};
const quarter: Record<AxisIndex, Matrix3> = {
  0: [1, 0, 0, 0, 0, -1, 0, 1, 0],
  1: [0, 0, 1, 0, 1, 0, -1, 0, 0],
  2: [0, -1, 0, 1, 0, 0, 0, 0, 1],
};
/** The 24 proper rotations of the cube; index 0 is the identity. */
export const vicsekRotations: Matrix3[] = [[1, 0, 0, 0, 1, 0, 0, 0, 1]];
{
  const key = (m: Matrix3): string => m.join(',');
  const seen = new Set([key(vicsekRotations[0]!)]);
  for (let i = 0; i < vicsekRotations.length; i++) {
    for (const q of Object.values(quarter)) {
      const m = mul(q, vicsekRotations[i]!);
      if (!seen.has(key(m))) { seen.add(key(m)); vicsekRotations.push(m); }
    }
  }
}
const rotationIndex = new Map(vicsekRotations.map((m, i) => [m.join(','), i]));
/** compose[a][b] = index of R_a · R_b. */
const compose: number[][] = vicsekRotations.map((a) => vicsekRotations.map((b) => rotationIndex.get(mul(a, b).join(','))!));
const turnRotation = (axis: AxisIndex, angle: VicsekAngle): number => {
  const q = rotationIndex.get(quarter[axis].join(','))!;
  return angle === 90 ? q : angle === 180 ? compose[q]![q]! : compose[q]![compose[q]![q]!]!;
};
/** The six face directions, in BoxGeometry material order: +X, −X, +Y, −Y, +Z, −Z. */
export const faceDirections: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const applyMatrix = (m: Matrix3, v: Vec3): Vec3 => [
  m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
  m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2],
  m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2],
];
/** fixes[r][f]: rotation r maps face direction f onto itself. */
const fixes: boolean[][] = vicsekRotations.map((m) => faceDirections.map((d) => applyMatrix(m, d).join(',') === d.join(',')));

// ---------- geometry ----------

const digits = (value: number, level: number): number[] => {
  const out: number[] = [];
  let v = value;
  for (let d = 0; d < level; d++) {
    const r = (((v + 1) % 3) + 3) % 3 - 1;
    out.push(r);
    v = (v - r) / 3;
  }
  return out;
};

export const isVicsekCell = (p: Vec3, level: number): boolean => {
  const e = (3 ** level - 1) / 2;
  if (p.some((c) => Math.abs(c) > e)) return false;
  const dx = digits(p[0], level); const dy = digits(p[1], level); const dz = digits(p[2], level);
  for (let d = 0; d < level; d++) if (Number(dx[d] !== 0) + Number(dy[d] !== 0) + Number(dz[d] !== 0) > 1) return false;
  return true;
};

/** Bit d is set iff digit d of the layer coordinate is non-zero. */
export const planeProfile = (layer: number, level: number): number =>
  digits(layer, level).reduce((mask, digit, d) => (digit !== 0 ? mask | (1 << d) : mask), 0);

/** The in-plane cells (u, v) of every layer with this profile. */
export const profileCells = (profile: number, level: number): Array<[number, number]> => {
  const e = (3 ** level - 1) / 2;
  const out: Array<[number, number]> = [];
  for (let u = -e; u <= e; u++) for (let v = -e; v <= e; v++) {
    const du = digits(u, level); const dv = digits(v, level);
    let ok = true;
    for (let d = 0; d < level && ok; d++) {
      if ((profile >> d) & 1) ok = du[d] === 0 && dv[d] === 0;
      else ok = Number(du[d] !== 0) + Number(dv[d] !== 0) <= 1;
    }
    if (ok) out.push([u, v]);
  }
  return out;
};

// ---------- target enumeration (one plane profile) ----------

export interface ProfileTarget {
  pivot: [number, number];
  cells: Array<[number, number]>;
  angles: VicsekAngle[];
}

const rotate2 = ([u, v]: [number, number], [pu, pv]: [number, number], angle: VicsekAngle): [number, number] => {
  const x = u - pu; const y = v - pv;
  if (angle === 90) return [pu - y, pv + x];
  if (angle === -90) return [pu + y, pv - x];
  return [pu - x, pv - y];
};
const cellKey = (c: readonly number[]): string => c.join(',');

/** Squared radial bounds of a unit square, in doubled coordinates (exact). */
const radial = (x: number, y: number): [number, number] => {
  const a = Math.abs(2 * x); const b = Math.abs(2 * y);
  return [Math.max(a - 1, 0) ** 2 + Math.max(b - 1, 0) ** 2, (a + 1) ** 2 + (b + 1) ** 2];
};
const collides = (moving: Array<[number, number]>, blockers: Array<[number, number]>, pivot: [number, number], angle: VicsekAngle, cache: Map<string, boolean>): boolean => {
  for (const m of moving) for (const b of blockers) {
    const x = m[0] - pivot[0]; const y = m[1] - pivot[1];
    const bx = b[0] - pivot[0]; const by = b[1] - pivot[1];
    const rm = radial(x, y); const rb = radial(bx, by);
    if (rm[0] >= rb[1] || rb[0] >= rm[1]) continue;
    const k = `${x},${y},${bx},${by},${angle}`;
    let hit = cache.get(k);
    if (hit === undefined) { hit = collisionAngleForPair([x, y], [bx, by], (angle * Math.PI) / 180) !== null; cache.set(k, hit); }
    if (hit) return true;
  }
  return false;
};

const squareAround = (cells: Array<[number, number]>, pivot: [number, number]): boolean => {
  let minU = Infinity; let maxU = -Infinity; let minV = Infinity; let maxV = -Infinity;
  for (const [u, v] of cells) { minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v); }
  return maxU - minU === maxV - minV && (minU + maxU) / 2 === pivot[0] && (minV + maxV) / 2 === pivot[1];
};

const profileCache = new Map<string, ProfileTarget[]>();
/**
 * Every legal turn target of a plane profile, with the angles at which it is
 * legal. Deterministic order: by pivot, then by cell list.
 */
export const enumerateProfileTargets = (profile: number, level: number): ProfileTarget[] => {
  const cacheKey = `${level}:${profile}`;
  const cached = profileCache.get(cacheKey);
  if (cached) return cached;
  const plane = profileCells(profile, level);
  const present = new Set(plane.map(cellKey));
  const e = (3 ** level - 1) / 2;
  const pivots: Array<[number, number]> = [];
  for (let u = -e; u <= e; u++) for (let v = -e; v <= e; v++) pivots.push([u, v]);
  for (let u = -e + 0.5; u <= e - 0.5; u++) for (let v = -e + 0.5; v <= e - 0.5; v++) pivots.push([u, v]);
  const collisionCache = new Map<string, boolean>();
  const found = new Map<string, { pivot: [number, number]; cells: Array<[number, number]> }>();

  for (const pivot of pivots) {
    for (const angle of vicsekAngles) {
      // 1. orbits that close on occupied sites
      const orbits: Array<Array<[number, number]>> = [];
      const permanent: Array<[number, number]> = [];
      const seen = new Set<string>();
      for (const cell of plane) {
        if (seen.has(cellKey(cell))) continue;
        const orbit: Array<[number, number]> = [cell];
        for (let next = rotate2(cell, pivot, angle); cellKey(next) !== cellKey(cell); next = rotate2(next, pivot, angle)) orbit.push(next);
        if (orbit.every((c) => present.has(cellKey(c)))) { orbits.push(orbit); orbit.forEach((c) => seen.add(cellKey(c))); }
        else { permanent.push(cell); seen.add(cellKey(cell)); }
      }
      if (!orbits.length) continue;
      // 2. orbits blocked by cells that can never move, to a fixpoint
      const alive = orbits.map(() => true);
      const blockers = [...permanent];
      for (let changed = true; changed;) {
        changed = false;
        orbits.forEach((orbit, i) => {
          if (alive[i] && collides(orbit, blockers, pivot, angle, collisionCache)) { alive[i] = false; blockers.push(...orbit); changed = true; }
        });
      }
      const live = orbits.map((_, i) => i).filter((i) => alive[i]);
      if (!live.length) continue;
      // 3. implications: moving i would hit j, so j must move too
      const successors = new Map<number, number[]>();
      for (const i of live) successors.set(i, live.filter((j) => j !== i && collides(orbits[i]!, orbits[j]!, pivot, angle, collisionCache)));
      // 4. condense mutually implying orbits; walk the DAG, successors first
      const closure = new Map<number, Set<number>>();
      for (const i of live) {
        const reached = new Set([i]); const stack = [i];
        while (stack.length) for (const j of successors.get(stack.pop()!) ?? []) if (!reached.has(j)) { reached.add(j); stack.push(j); }
        closure.set(i, reached);
      }
      const componentOf = new Map<number, number>(); const components: number[][] = [];
      for (const i of live) {
        if (componentOf.has(i)) continue;
        const members = [...closure.get(i)!].filter((j) => closure.get(j)!.has(i));
        members.forEach((j) => componentOf.set(j, components.length));
        components.push(members);
      }
      const order = components.map((_, c) => c).sort((a, b) => closure.get(components[a]![0]!)!.size - closure.get(components[b]![0]!)!.size);
      const componentSuccessors = components.map((members, c) => {
        const out = new Set<number>();
        for (const i of members) for (const j of successors.get(i) ?? []) if (componentOf.get(j) !== c) out.add(componentOf.get(j)!);
        return [...out];
      });
      let count = 0;
      const walk = (position: number, chosen: boolean[]): void => {
        if (++count > 1_000_000) throw new Error(`Vicsek L${level} profile ${profile}: closed-set cap reached`);
        if (position === order.length) {
          const cells = components.flatMap((members, c) => (chosen[c] ? members.flatMap((i) => orbits[i]!) : []));
          if (!cells.length || !squareAround(cells, pivot)) return;
          cells.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          const k = `${pivot.join(',')}|${cells.map(cellKey).join(';')}`;
          if (!found.has(k)) found.set(k, { pivot, cells });
          return;
        }
        const c = order[position]!;
        walk(position + 1, chosen);
        if (componentSuccessors[c]!.every((s) => chosen[s])) { const next = [...chosen]; next[c] = true; walk(position + 1, next); }
      };
      walk(0, components.map(() => false));
    }
  }

  // Legal angles of each candidate: closed under the turn and no sweep collision.
  const targets: ProfileTarget[] = [];
  for (const { pivot, cells } of found.values()) {
    const moving = new Set(cells.map(cellKey));
    const stationary = plane.filter((c) => !moving.has(cellKey(c)));
    const angles = vicsekAngles.filter((angle) =>
      cells.every((c) => moving.has(cellKey(rotate2(c, pivot, angle)))) && !collides(cells, stationary, pivot, angle, collisionCache));
    if (angles.length) targets.push({ pivot, cells, angles });
  }
  targets.sort((a, b) => a.pivot[0] - b.pivot[0] || a.pivot[1] - b.pivot[1] || a.cells.length - b.cells.length
    || a.cells.map(cellKey).join(';').localeCompare(b.cells.map(cellKey).join(';')));
  profileCache.set(cacheKey, targets);
  return targets;
};

// ---------- the puzzle ----------

export interface VicsekTarget {
  /** Stable id, e.g. `X+3:p0,0:n5`. */
  id: string;
  axis: AxisIndex;
  layer: number;
  /** Pivot in the layer's (u, v) coordinates (may be half-integer). */
  pivot: [number, number];
  /** The pivot in 3D. */
  pivot3: Vec3;
  /** Slots the target turns (the target is geometric: whatever piece sits there moves). */
  slots: number[];
  angles: VicsekAngle[];
  /** True when the target is the whole layer. */
  whole: boolean;
  /** Side of the square outline, in cells. */
  side: number;
}

export interface VicsekPuzzle {
  level: VicsekLevel;
  extent: number;
  /** Cell positions; piece i starts in slot i. */
  slots: Vec3[];
  slotAt: (p: Vec3) => number;
  /** Face directions (indices into {@link faceDirections}) of each slot that touch no other cell. */
  exposed: number[][];
  /** Slots with no exposed face: their cell is invisible and always counts as solved. */
  enclosed: boolean[];
  targets: VicsekTarget[];
  /** Target indices of each layer, keyed `${axis}:${layer}`: the whole layer first, then by size (largest first). */
  layerTargets: Map<string, number[]>;
  /** For each target and angle, the slot each slot is sent to (only the target's own slots). */
  turnMaps: Map<string, Map<number, number>>;
  scrambleLength: number;
}

export interface VicsekMove { target: number; angle: VicsekAngle }

/** slotOf[piece] = current slot; rot[piece] = index into {@link vicsekRotations}. */
export interface VicsekState { slotOf: number[]; pieceAt: number[]; rot: number[] }

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
export const layerKey = (axis: AxisIndex, layer: number): string => `${axis}:${layer}`;

const puzzleCache = new Map<number, VicsekPuzzle>();
export const createVicsekPuzzle = (level: VicsekLevel): VicsekPuzzle => {
  const cached = puzzleCache.get(level);
  if (cached) return cached;
  const extent = (3 ** level - 1) / 2;
  const size = 3 ** level;
  const slots: Vec3[] = [];
  for (let x = -extent; x <= extent; x++) for (let y = -extent; y <= extent; y++) for (let z = -extent; z <= extent; z++) {
    if (isVicsekCell([x, y, z], level)) slots.push([x, y, z]);
  }
  const lattice = new Int32Array(size ** 3).fill(-1);
  const index = (p: Vec3): number => ((p[0] + extent) * size + p[1] + extent) * size + p[2] + extent;
  slots.forEach((p, i) => { lattice[index(p)] = i; });
  const slotAt = (p: Vec3): number => (p.some((c) => Math.abs(c) > extent) ? -1 : lattice[index(p)]!);
  const exposed = slots.map((p) => faceDirections.flatMap((d, f) => (slotAt([p[0] + d[0], p[1] + d[1], p[2] + d[2]]) < 0 ? [f] : [])));

  const targets: VicsekTarget[] = [];
  const layerTargets = new Map<string, number[]>();
  const turnMaps = new Map<string, Map<number, number>>();
  for (const axis of [0, 1, 2] as AxisIndex[]) {
    const [iu, iv] = perpIndices[axis];
    for (let layer = -extent; layer <= extent; layer++) {
      const profile = planeProfile(layer, level);
      const planeSize = profileCells(profile, level).length;
      const at = (u: number, v: number): number => { const p: Vec3 = [0, 0, 0]; p[axis] = layer; p[iu] = u; p[iv] = v; return slotAt(p); };
      const list: number[] = [];
      for (const t of enumerateProfileTargets(profile, level)) {
        const pivot3: Vec3 = [0, 0, 0]; pivot3[axis] = layer; pivot3[iu] = t.pivot[0]; pivot3[iv] = t.pivot[1];
        const us = t.cells.map((c) => c[0]);
        const target: VicsekTarget = {
          id: `${axisNames[axis]}${signed(layer)}:p${t.pivot.join(',')}:n${t.cells.length}`,
          axis, layer, pivot: t.pivot, pivot3, slots: t.cells.map(([u, v]) => at(u, v)).sort((a, b) => a - b),
          angles: t.angles, whole: t.cells.length === planeSize, side: Math.max(...us) - Math.min(...us) + 1,
        };
        if (target.slots.some((s) => s < 0)) throw new Error(`Target ${target.id} leaves the fractal`);
        const ti = targets.length;
        targets.push(target);
        list.push(ti);
        for (const angle of target.angles) {
          const map = new Map<number, number>();
          for (const [u, v] of t.cells) { const [nu, nv] = rotate2([u, v], t.pivot, angle); map.set(at(u, v), at(nu, nv)); }
          turnMaps.set(`${ti}:${angle}`, map);
        }
      }
      list.sort((a, b) => Number(targets[b]!.whole) - Number(targets[a]!.whole) || targets[b]!.slots.length - targets[a]!.slots.length || a - b);
      layerTargets.set(layerKey(axis, layer), list);
    }
  }
  const puzzle: VicsekPuzzle = {
    level, extent, slots, slotAt, exposed, enclosed: exposed.map((f) => f.length === 0), targets, layerTargets, turnMaps,
    scrambleLength: [0, 20, 40, 60][level]!,
  };
  puzzleCache.set(level, puzzle);
  return puzzle;
};

export const solvedVicsekState = (puzzle: VicsekPuzzle): VicsekState => ({
  slotOf: puzzle.slots.map((_, i) => i), pieceAt: puzzle.slots.map((_, i) => i), rot: puzzle.slots.map(() => 0),
});
export const cloneVicsekState = (s: VicsekState): VicsekState => ({ slotOf: s.slotOf.slice(), pieceAt: s.pieceAt.slice(), rot: s.rot.slice() });

/** Pieces the move turns, in the given state. */
export const vicsekMovedPieces = (puzzle: VicsekPuzzle, state: VicsekState, target: number): number[] =>
  puzzle.targets[target]!.slots.map((s) => state.pieceAt[s]!);

export const isVicsekMoveLegal = (puzzle: VicsekPuzzle, move: VicsekMove): boolean =>
  puzzle.turnMaps.has(`${move.target}:${move.angle}`);

export const applyVicsekMove = (puzzle: VicsekPuzzle, state: VicsekState, move: VicsekMove): VicsekState => {
  const map = puzzle.turnMaps.get(`${move.target}:${move.angle}`);
  if (!map) throw new Error(`Target ${puzzle.targets[move.target]?.id ?? move.target} cannot turn ${move.angle}°`);
  const r = turnRotation(puzzle.targets[move.target]!.axis, move.angle);
  const next = cloneVicsekState(state);
  for (const [from, to] of map) {
    const piece = state.pieceAt[from]!;
    next.slotOf[piece] = to; next.pieceAt[to] = piece; next.rot[piece] = compose[r]![state.rot[piece]!]!;
  }
  return next;
};

export const inverseVicsekMove = (move: VicsekMove): VicsekMove =>
  ({ target: move.target, angle: move.angle === 180 ? 180 : (-move.angle as VicsekAngle) });

const inverseRotation: number[] = vicsekRotations.map((_, a) => compose[a]!.indexOf(0));

/**
 * Exposed faces showing the wrong colour, for the best whole-puzzle
 * orientation: turning every layer of an axis together only re-orients the
 * puzzle, so the colour scheme may be rotated as a whole (as on the
 * octahedron page).
 */
export const wrongVicsekFaces = (puzzle: VicsekPuzzle, state: VicsekState): number => {
  let best = Infinity;
  for (let g = 0; g < vicsekRotations.length && best > 0; g++) {
    const gi = inverseRotation[g]!;
    let wrong = 0;
    state.slotOf.forEach((slot, piece) => {
      // The face shown in world direction d is R⁻¹d; it should be g⁻¹d, i.e. R·g⁻¹ fixes d.
      const r = compose[state.rot[piece]!]![gi]!;
      if (r === 0) return;
      for (const f of puzzle.exposed[slot]!) if (!fixes[r]![f]) wrong++;
    });
    best = Math.min(best, wrong);
  }
  return best;
};
/** Solved as seen: every exposed face shows its direction's colour (up to a whole-puzzle rotation). Enclosed cells never matter. */
export const isVicsekSolved = (puzzle: VicsekPuzzle, state: VicsekState): boolean => wrongVicsekFaces(puzzle, state) === 0;

/** Random scramble: a random layer, then a random target of it, then a random legal angle. */
export const vicsekScramble = (puzzle: VicsekPuzzle, random: () => number = Math.random, length = puzzle.scrambleLength): VicsekMove[] => {
  const layers = [...puzzle.layerTargets.values()];
  const out: VicsekMove[] = [];
  for (let i = 0; i < length; i++) {
    const list = layers[Math.floor(random() * layers.length)]!;
    const target = list[Math.floor(random() * list.length)]!;
    const angles = puzzle.targets[target]!.angles;
    out.push({ target, angle: angles[Math.floor(random() * angles.length)]! });
  }
  return out;
};

/** Human label of a target: `X+3 · whole layer` or `X+1 · 4 cells @ (0, 0)`. */
export const vicsekTargetLabel = (target: VicsekTarget): string =>
  `${axisNames[target.axis]}${signed(target.layer)} · ${target.whole ? 'whole layer' : `${target.slots.length} cell${target.slots.length === 1 ? '' : 's'} @ (${target.pivot.join(', ')})`}`;
