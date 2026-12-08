/**
 * Level 5 solves through the registered algorithm on the compact model.
 *   node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/solve-l5.ts <seed> <length>
 *   node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/solve-l5.ts <seed> direct
 * `direct` builds a state straight from the group description (uniform even
 * permutation and zero-sum orientations on every orbit, then a random element
 * of V realised by generator exponents) with no scramble word at all.
 * Writes out/L5/solve-<mode>-seed<seed>.json.
 */
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createSeededRng, scrambleState } from '../../../packages/solver-core/src/benchmark/scramble';
import { level5InnerSquareCertifiedAlgorithm, prepareLevel5 } from '../../../packages/solver-core/src/algorithms/innerSquareLevel5Solver';
import { expandCombination } from '../../../packages/solver-core/src/algorithms/mengerGeoSignature';
import { rotMul, rotInv } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { atomRot, geoDest, geoSites } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import type { GeoPuzzleState } from '../../../packages/solver-core/src/model/geoPuzzleModel';

const seed = Number(process.argv[2] ?? 1); const mode = process.argv[3] ?? '20';
const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const ctx = await prepareLevel5((m) => console.log(m));
const { model, g, orbits } = ctx;
let state = model.createState(5);
let scrambleMoves = 0;
if (mode === 'direct') {
  const rand = createSeededRng(seed);
  const siteOf = state.siteOf, rotation = state.rotation;
  for (let o = 0; o < orbits.orbits.length; o++) {
    const sites = orbits.orbits[o]!; const perm = Array.from(sites);
    for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j]!, perm[i]!]; }
    const local = new Map<number, number>(); sites.forEach((x, i) => local.set(x, i));
    let parity = 0; const seen = new Uint8Array(perm.length);
    for (let i = 0; i < perm.length; i++) { if (seen[i]) continue; let c = i, n = 0; while (!seen[c]) { seen[c] = 1; c = local.get(perm[c]!)!; n++; } parity ^= (n + 1) & 1; }
    if (parity) [perm[0], perm[1]] = [perm[1]!, perm[0]!];
    sites.forEach((p, i) => { siteOf[p] = perm[i]!; });
    // Local orientations uniform in H, last one completing the zero abelian sum.
    const h = orbits.freedom[o]!;
    // Trivial holonomy: the orientation is forced by the transport (tau = identity).
    if (h.length === 1) { sites.forEach((p) => { rotation[p] = rotMul[orbits.ref[siteOf[p]!]!]![rotInv[orbits.ref[p]!]!]!; }); continue; }
    const phase = ctx.sig.phase[o]!; const sum = [0, 0];
    sites.forEach((p, i) => {
      let tau = h[Math.floor(rand() * h.length)]!;
      if (i === sites.length - 1) {
        // Pick the element whose phase cancels the running sum (all cosets of [H,H] are hit).
        tau = h.find((e) => phase.get(e)!.every((v, c) => (v + sum[c]!) % (h.length === 3 ? 3 : 4) === 0))!;
      }
      phase.get(tau)!.forEach((v, c) => { sum[c] = (sum[c]! + v) % (h.length === 3 ? 3 : 4); });
      rotation[p] = rotMul[orbits.ref[siteOf[p]!]!]![rotMul[tau]![rotInv[orbits.ref[p]!]!]!]!;
    });
  }
  // A random element of V: each basis row with a random coefficient.
  const pieceAt = new Int32Array(g.N); siteOf.forEach((x, p) => { pieceAt[x] = p; });
  for (const row of ctx.sig.basis4.values()) {
    const c = Math.floor(rand() * 4);
    for (let i = 0; i < c; i++) for (const a of expandCombination(row.word)) {
      const t = (a / 3) | 0, k = a - 3 * t; const mul = rotMul[atomRot(g, a)]!; const sel = geoSites(g, t); const pieces = Array.from(sel, (x) => pieceAt[x]!);
      sel.forEach((x, j) => { const d = geoDest(g, t, k, x); const q = pieces[j]!; pieceAt[d] = q; siteOf[q] = d; rotation[q] = mul[rotation[q]!]!; });
      scrambleMoves++;
    }
  }
} else {
  const length = Number(mode);
  const pool = (s: GeoPuzzleState) => level5InnerSquareCertifiedAlgorithm.scrambleMovePool!(model as never, s);
  const scrambled = scrambleState(model, state, createSeededRng(seed), length, pool);
  state = scrambled.state; scrambleMoves = scrambled.moves.length;
}
const displaced = state.siteOf.reduce((n, s, p) => n + (s !== p || state.rotation[p] ? 1 : 0), 0);
console.log(`input ready: ${displaced} cells displaced or turned (${ms()} ms)`);
const inputSha256 = createHash('sha256').update(Buffer.from(state.siteOf.buffer)).update(Buffer.from(state.rotation.buffer)).digest('hex');
const started = performance.now();
const result = await level5InnerSquareCertifiedAlgorithm.solve(model as never, state);
const solveMs = performance.now() - started;
const record = { level: 5, system: 'inner-square', mode, seed, scrambleMoves, displaced, inputSha256, success: result.success, moves: result.move_count, solveMs: Math.round(solveMs),
  observation: result.explanation[0]?.observation, notes: result.notes, generatedAt: new Date().toISOString() };
writeFileSync(`research/inner-square-expanded/out/L5/solve-${mode === 'direct' ? 'direct' : `n${mode}`}-seed${seed}.json`, JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify(record));
