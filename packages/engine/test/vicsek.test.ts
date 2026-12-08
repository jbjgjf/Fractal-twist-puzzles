import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { generateVicsek } from '../src/generateVicsek';
import { createVicsekPuzzleState } from '../src/vicsekPuzzleState';
import { validateFrameRotation } from '../src/rotationLegality';
import { applyTwistToCubies } from '../src/moves';

test('Vicsek levels have the expected unique cells and recursive digits', () => {
  for (let level = 1; level <= 5; level++) {
    const cells = generateVicsek(level);
    assert.equal(cells.length, 7 ** level);
    assert.equal(new Set(cells.map(c => c.homePosition.join(','))).size, cells.length);
    const extent = (3 ** level - 1) / 2;
    for (const cell of cells) {
      for (let scale = 1; scale < 3 ** level; scale *= 3) {
        const digits = cell.homePosition.map(x => Math.floor((x + extent) / scale) % 3);
        assert.ok(digits.filter(d => d !== 1).length <= 1);
      }
    }
  }
});

test('legal slice rotations preserve occupancy and four turns restore the puzzle', () => {
  for (const level of [1, 2]) {
    const state = createVicsekPuzzleState(level);
    const frame = state.frames.find(f => f.axisName === 'X' && f.layer === 0 && f.scale === 1)!;
    assert.equal(validateFrameRotation(state.cubies, frame, 90).legal, true);
    let cells = state.cubies;
    const occupied = (xs: typeof cells) => xs.map(c => c.currentPosition.join(',')).sort();
    for (let i = 0; i < 4; i++) cells = applyTwistToCubies(cells, frame.id, 90, state.frameById);
    assert.deepEqual(occupied(cells), occupied(state.cubies));
    for (const cell of cells) {
      assert.deepEqual(cell.currentPosition, cell.homePosition);
      assert.ok(Math.abs(Math.abs(cell.orientation.w) - 1) < 1e-9);
    }
  }
});
