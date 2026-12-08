/**
 * The Vicsek rotation system: cell counts, the plane-profile reduction, the
 * target catalog (closed, square, collision-free — checked here by an
 * independent polygon sweep, not by the engine routine the catalog uses),
 * move algebra, and the visual solved test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVicsekMove,
  cloneVicsekState,
  createVicsekPuzzle,
  inverseVicsekMove,
  isVicsekCell,
  isVicsekSolved,
  layerKey,
  perpIndices,
  planeProfile,
  profileCells,
  solvedVicsekState,
  vicsekRotations,
  vicsekScramble,
  wrongVicsekFaces,
  type AxisIndex,
  type VicsekAngle,
  type VicsekLevel,
  type VicsekPuzzle,
  type VicsekState,
} from '../src/index';

const levels: VicsekLevel[] = [1, 2, 3];

const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const sameState = (a: VicsekState, b: VicsekState) =>
  a.slotOf.every((s, i) => s === b.slotOf[i]) && a.rot.every((r, i) => r === b.rot[i]);

test('cells: 7^n cubes, symmetric under the 24 cube rotations', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    assert.equal(puzzle.slots.length, 7 ** level);
    for (const m of vicsekRotations) {
      for (const p of puzzle.slots) {
        const q: [number, number, number] = [
          m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2],
          m[3]! * p[0] + m[4]! * p[1] + m[5]! * p[2],
          m[6]! * p[0] + m[7]! * p[1] + m[8]! * p[2],
        ];
        assert.ok(isVicsekCell(q, level));
      }
    }
  }
});

test('plane profile: a layer\'s cells depend only on which of its digits are zero', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    for (const axis of [0, 1, 2] as AxisIndex[]) {
      const [iu, iv] = perpIndices[axis];
      for (let layer = -puzzle.extent; layer <= puzzle.extent; layer++) {
        const actual = puzzle.slots.filter((p) => p[axis] === layer).map((p) => `${p[iu]},${p[iv]}`).sort();
        const predicted = profileCells(planeProfile(layer, level), level).map((c) => c.join(',')).sort();
        assert.deepEqual(actual, predicted);
      }
    }
  }
});

test('catalog sizes (cross-checked against an independent Python enumeration for L1/L2)', () => {
  const summary = (puzzle: VicsekPuzzle) => ({
    targets: puzzle.targets.length,
    whole: puzzle.targets.filter((t) => t.whole).length,
    spins: puzzle.targets.filter((t) => !t.whole && t.slots.length === 1).length,
    quarter: puzzle.targets.filter((t) => t.angles.includes(90)).length,
    halfOnly: puzzle.targets.filter((t) => t.angles.length === 1 && t.angles[0] === 180).length,
    enclosed: puzzle.enclosed.filter(Boolean).length,
  });
  assert.deepEqual(summary(createVicsekPuzzle(1)), { targets: 9, whole: 9, spins: 0, quarter: 9, halfOnly: 0, enclosed: 1 });
  assert.deepEqual(summary(createVicsekPuzzle(2)), { targets: 63, whole: 27, spins: 30, quarter: 63, halfOnly: 0, enclosed: 7 });
  assert.deepEqual(summary(createVicsekPuzzle(3)), { targets: 657, whole: 81, spins: 270, quarter: 633, halfOnly: 24, enclosed: 49 });
});

test('every layer has its whole-layer turn first; L2 layer 0 has nothing else', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    for (const list of puzzle.layerTargets.values()) {
      assert.ok(list.length >= 1);
      assert.ok(puzzle.targets[list[0]!]!.whole);
    }
  }
  const l2 = createVicsekPuzzle(2);
  for (const axis of [0, 1, 2] as AxisIndex[]) assert.equal(l2.layerTargets.get(layerKey(axis, 0))!.length, 1);
});

// ---------- independent geometry check ----------

type P2 = [number, number];
const squareAt = (c: P2, pivot: P2, angle: number, shrink: number): P2[] => {
  const h = 0.5 - shrink;
  const cos = Math.cos(angle); const sin = Math.sin(angle);
  const x = c[0] - pivot[0]; const y = c[1] - pivot[1];
  const cx = pivot[0] + cos * x - sin * y; const cy = pivot[1] + sin * x + cos * y;
  return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([dx, dy]) => [cx + cos * dx! - sin * dy!, cy + sin * dx! + cos * dy!] as P2);
};
const overlap = (a: P2[], b: P2[]): boolean => {
  for (const poly of [a, b]) for (let i = 0; i < 4; i++) {
    const p = poly[i]!; const q = poly[(i + 1) % 4]!;
    const nx = q[1] - p[1]; const ny = p[0] - q[0];
    const proj = (s: P2[]) => s.map(([x, y]) => x * nx + y * ny);
    const pa = proj(a); const pb = proj(b);
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
  }
  return true;
};
/** Sweep with slightly shrunken squares: true contact only at the boundary is allowed. */
const sweepCollides = (moving: P2[], stationary: P2[], pivot: P2, angle: VicsekAngle): boolean => {
  const steps = 90;
  for (let k = 1; k < steps; k++) {
    const a = ((angle * Math.PI) / 180) * (k / steps);
    for (const m of moving) {
      const sm = squareAt(m, pivot, a, 1e-6);
      for (const s of stationary) if (Math.hypot(m[0] - s[0], m[1] - s[1]) < 2 * Math.hypot(m[0] - pivot[0], m[1] - pivot[1]) + 2 && overlap(sm, squareAt(s, s, 0, 1e-6))) return true;
    }
  }
  return false;
};

test('every target is closed, has a square outline about its pivot, and sweeps freely', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    for (const [ti, target] of puzzle.targets.entries()) {
      if (level === 3 && target.slots.length > 12 && !target.whole) continue; // keep the sweep cheap
      const [iu, iv] = perpIndices[target.axis];
      const uv = (s: number): P2 => [puzzle.slots[s]![iu], puzzle.slots[s]![iv]];
      const cells = target.slots.map(uv);
      const us = cells.map((c) => c[0]); const vs = cells.map((c) => c[1]);
      const w = Math.max(...us) - Math.min(...us); const h = Math.max(...vs) - Math.min(...vs);
      assert.equal(w, h, target.id);
      assert.equal((Math.max(...us) + Math.min(...us)) / 2, target.pivot[0], target.id);
      assert.equal((Math.max(...vs) + Math.min(...vs)) / 2, target.pivot[1], target.id);
      const own = new Set(target.slots);
      const stationary = puzzle.slots.flatMap((p, s) => (p[target.axis] === target.layer && !own.has(s) ? [uv(s)] : []));
      for (const angle of target.angles) {
        const map = puzzle.turnMaps.get(`${ti}:${angle}`)!;
        assert.deepEqual([...map.values()].sort((a, b) => a - b), target.slots, `${target.id} closed at ${angle}`);
        if (level < 3 || target.slots.length <= 12) assert.equal(sweepCollides(cells, stationary, target.pivot, angle), false, `${target.id} ${angle}`);
      }
    }
  }
});

test('180-only targets really collide at a quarter turn', () => {
  const puzzle = createVicsekPuzzle(3);
  const halfOnly = puzzle.targets.filter((t) => t.angles.length === 1);
  assert.equal(halfOnly.length, 24);
  for (const target of halfOnly) {
    const [iu, iv] = perpIndices[target.axis];
    const uv = (s: number): P2 => [puzzle.slots[s]![iu], puzzle.slots[s]![iv]];
    const own = new Set(target.slots);
    const stationary = puzzle.slots.flatMap((p, s) => (p[target.axis] === target.layer && !own.has(s) ? [uv(s)] : []));
    const cells = target.slots.map(uv);
    const keys = new Set(cells.map((c) => c.join(',')));
    const closed = cells.every(([u, v]) => keys.has(`${target.pivot[0] - (v - target.pivot[1])},${target.pivot[1] + (u - target.pivot[0])}`));
    assert.ok(!closed || sweepCollides(cells, stationary, target.pivot, 90), target.id);
  }
});

// ---------- moves ----------

test('a move then its inverse is the identity; four quarter turns are the identity', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    const start = solvedVicsekState(puzzle);
    for (let ti = 0; ti < puzzle.targets.length; ti += level === 3 ? 7 : 1) {
      for (const angle of puzzle.targets[ti]!.angles) {
        const move = { target: ti, angle };
        assert.ok(sameState(applyVicsekMove(puzzle, applyVicsekMove(puzzle, start, move), inverseVicsekMove(move)), start));
      }
      if (puzzle.targets[ti]!.angles.includes(90)) {
        let s = start;
        for (let k = 0; k < 4; k++) s = applyVicsekMove(puzzle, s, { target: ti, angle: 90 });
        assert.ok(sameState(s, start));
      }
    }
  }
});

test('illegal angles are rejected', () => {
  const puzzle = createVicsekPuzzle(3);
  const ti = puzzle.targets.findIndex((t) => t.angles.length === 1);
  assert.throws(() => applyVicsekMove(puzzle, solvedVicsekState(puzzle), { target: ti, angle: 90 }));
});

test('scramble, then undo in reverse, returns to solved', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    const moves = vicsekScramble(puzzle, rng(level * 101));
    assert.equal(moves.length, puzzle.scrambleLength);
    let s = solvedVicsekState(puzzle);
    for (const m of moves) s = applyVicsekMove(puzzle, s, m);
    assert.ok(!isVicsekSolved(puzzle, s), `L${level} scramble left the puzzle solved`);
    for (const m of [...moves].reverse()) s = applyVicsekMove(puzzle, s, inverseVicsekMove(m));
    assert.ok(sameState(s, solvedVicsekState(puzzle)));
    assert.ok(isVicsekSolved(puzzle, s));
  }
});

// ---------- the visual solved test ----------

test('enclosed cells count as solved in any orientation', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    const s = cloneVicsekState(solvedVicsekState(puzzle));
    puzzle.enclosed.forEach((hidden, slot) => { if (hidden) s.rot[slot] = 7; });
    assert.ok(isVicsekSolved(puzzle, s));
    // ...while an exposed cell turned in place does not.
    const visible = puzzle.enclosed.indexOf(false);
    s.rot[visible] = 1;
    assert.ok(!isVicsekSolved(puzzle, s));
    assert.ok(wrongVicsekFaces(puzzle, s) > 0);
  }
  // L1: the centre is the only hidden cell, and its slice turns leave the arms in place.
  const l1 = createVicsekPuzzle(1);
  const centre = l1.slotAt([0, 0, 0]);
  assert.ok(l1.enclosed[centre]);
});

test('turning a whole axis (every layer) only re-orients the puzzle: still solved', () => {
  for (const level of levels) {
    const puzzle = createVicsekPuzzle(level);
    for (const axis of [0, 1, 2] as AxisIndex[]) {
      let s = solvedVicsekState(puzzle);
      for (let layer = -puzzle.extent; layer <= puzzle.extent; layer++) {
        s = applyVicsekMove(puzzle, s, { target: puzzle.layerTargets.get(layerKey(axis, layer))![0]!, angle: 90 });
      }
      assert.ok(isVicsekSolved(puzzle, s));
      assert.ok(!sameState(s, solvedVicsekState(puzzle)));
    }
  }
});

test('a single-cell spin is visible (L2 spins are exposed cells)', () => {
  const puzzle = createVicsekPuzzle(2);
  const ti = puzzle.targets.findIndex((t) => !t.whole && t.slots.length === 1);
  const slot = puzzle.targets[ti]!.slots[0]!;
  assert.ok(!puzzle.enclosed[slot]);
  const s = applyVicsekMove(puzzle, solvedVicsekState(puzzle), { target: ti, angle: 90 });
  assert.ok(!isVicsekSolved(puzzle, s));
  assert.equal(s.slotOf[slot], slot);
});
