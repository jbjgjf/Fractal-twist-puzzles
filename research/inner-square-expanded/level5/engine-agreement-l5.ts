/**
 * Level 5: the GeoGroup's atoms agree with the engine. A seeded sample of
 * atoms from every family is applied by the engine (applyMove on the full
 * 3.2M-cell state, with the engine's own legality judge) and every selected
 * cell's destination and orientation is compared with GeoGroup. Every ring
 * target's selector is also compared with its GeoGroup selection count.
 * Run: node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/engine-agreement-l5.ts
 */
import { writeFileSync } from 'node:fs';
import { createMengerPuzzleState, loadMoveSystemData, validateTurnTargetRotation } from '../../../packages/engine/src/index';
import { createMengerPuzzleModel } from '../../../packages/solver-core/src/model/mengerPuzzleModel';
import { getLevel5Context } from '../../../packages/solver-core/src/algorithms/innerSquareLevel5Solver';
import { atomRot, geoDest, geoSites, KIND_BLOCK, KIND_FRAME, KIND_RING, KIND_SLAB } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { localLegalityCubies, rotationOfCubie } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';

const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
await loadMoveSystemData('inner-square', 5);
const ctx = await getLevel5Context((m) => console.log(m));
const { g } = ctx;
const state = createMengerPuzzleState(5, { moveSystem: 'inner-square', materializeCubies: true });
console.log(`engine state ${ms()} ms`);
const model = createMengerPuzzleModel('inner-square');
// Engine ring targets vs GeoGroup selections (ids, counts, pivots).
let rings = 0;
for (let t = 0; t < g.T; t++) {
  if (g.kind[t] !== KIND_RING) continue;
  const target = state.turnTargetById.get(g.ids[t]!);
  if (!target || target.affectedCountEstimate !== g.len[t] || target.pivot.some((v, i) => 2 * v !== g.P[3 * t + i])) throw new Error(`Ring ${g.ids[t]} differs`);
  const first = geoSites(g, t)[0]!;
  if (!target.selector([g.x[first]!, g.y[first]!, g.z[first]!])) throw new Error(`Ring selector ${g.ids[t]} misses a selected cell`);
  rings++;
}
if (rings !== state.turnTargets.filter((t) => t.family === 'ring').length) throw new Error('Ring target counts differ');
console.log(`${rings} ring targets agree ${ms()} ms`);
const byPosition = new Int32Array(g.S ** 3).fill(-1);
state.cubies.forEach((c, i) => { const [x, y, z] = c.homePosition; byPosition[((x + g.E) * g.S + y + g.E) * g.S + z + g.E] = i; });
const cubieAt = (p: [number, number, number]) => { const i = byPosition[((p[0] + g.E) * g.S + p[1] + g.E) * g.S + p[2] + g.E]!; return i < 0 ? undefined : state.cubies[i]; };
let seed = 12345; const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const families = [KIND_FRAME, KIND_BLOCK, KIND_SLAB, KIND_RING];
const byFamily = families.map((kind) => { const out: number[] = []; for (let t = 0; t < g.T; t++) if (g.kind[t] === kind) out.push(t); return out; });
const report: Array<{ atom: string; cells: number }> = [];
for (const [fi, list] of byFamily.entries()) for (let n = 0; n < (fi === 0 ? 8 : 24); n++) {
  const t = list[Math.floor(rand() * list.length)]!;
  const ks = [0, 1, 2].filter((k) => (g.mask[t]! >> k) & 1); const k = ks[Math.floor(rand() * ks.length)]!; const a = 3 * t + k;
  const move = ctx.codec.moveOf(a);
  if (move.targetKind === 'extension') {
    const target = state.turnTargetById.get(move.extensionTargetId!)!;
    if (!validateTurnTargetRotation(localLegalityCubies(target, cubieAt, g.E), target, move.angle).legal) throw new Error(`Engine rejects ${move.notation}`);
  }
  const after = model.applyMove(state, move);
  if (after.cubies === state.cubies) throw new Error(`Engine did not apply ${move.notation}`);
  const rot = atomRot(g, a);
  for (const s of geoSites(g, t)) {
    const c = after.cubies[byPosition[((g.x[s]! + g.E) * g.S + g.y[s]! + g.E) * g.S + g.z[s]! + g.E]!]!;
    const d = geoDest(g, t, k, s);
    if (c.currentPosition[0] !== g.x[d] || c.currentPosition[1] !== g.y[d] || c.currentPosition[2] !== g.z[d]) throw new Error(`${move.notation}: destination of ${c.id} differs`);
    if (rotationOfCubie(c) !== rot) throw new Error(`${move.notation}: rotation of ${c.id} differs`);
  }
  report.push({ atom: `${move.targetId}:${move.angle}`, cells: g.len[t]! });
}
writeFileSync('research/inner-square-expanded/out/L5/engine-agreement.json', JSON.stringify({ level: 5, ringTargetsCompared: rings, sampledAtoms: report.length, cellsCompared: report.reduce((n, r) => n + r.cells, 0), report }, null, 1) + '\n');
console.log(`${report.length} sampled atoms agree cell for cell (${ms()} ms)`);
