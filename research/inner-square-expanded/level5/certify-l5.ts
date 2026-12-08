/**
 * Level 5 certificate for the hypotheses of the conditional completeness
 * theorem (docs/proofs/inner-square-level5.md), re-derived from the shipped
 * data with no discovery search:
 *   - catalog hash and standard atom count M_5,
 *   - every orbit has >= 5 sites and a stored pure 3-cycle with Psi = 0 whose
 *     conjugate-support hypergraph connects the orbit,
 *   - every orbit's stabilizer chain (G, G_x, G_{x,y} on the tool's support)
 *     is transitive, by exhaustive breadth-first search,
 *   - required two-site twists exist with Psi = 0 and the right local kind,
 *   - the Z4 image V, every row re-realised by its generator exponents,
 *   - the exact group order and counting lower bounds in big-integer arithmetic.
 * Run: node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/certify-l5.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { loadL5Group, catalogText } from './geo-cache';
import { rotMul, rotInv } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { geoContains, geoDest, geoOrbits, geoSites, KIND_FRAME, KIND_RING } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { forTargetsAt, geoIncidence } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
import { GeoSignature } from '../../../packages/solver-core/src/algorithms/mengerGeoSignature';
import { GeoChain, rebasedCycle } from '../../../packages/solver-core/src/algorithms/mengerGeoReduction';
import { geoActionOver, localRotation, rotationOrder } from '../../../packages/solver-core/src/algorithms/mengerGeoWord';

const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const log = (m: string) => console.log(`${m} (${ms()} ms)`);
const data = JSON.parse(readFileSync('packages/solver-core/src/algorithms/innerSquareToolsL5.json', 'utf8')) as
  { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> };
const g = loadL5Group(log);
const catalogReport = JSON.parse(readFileSync('research/inner-square-expanded/out/L5/catalog-report.json', 'utf8'));
assert.equal(createHash('sha256').update(catalogText().trimEnd()).digest('hex'), catalogReport.catalogSha256, 'Catalog differs from its exported report');
const rollTargets = (n: number): bigint => (100n * 20n ** BigInt(n - 1) + 272n * 8n ** BigInt(n - 1) + 648n * 3n ** BigInt(n - 1)) / 85n;
let coarser = 0n; for (let d = 1; d < 5; d++) coarser += rollTargets(d);
let standardAtoms = 0, ringAtoms = 0;
for (let t = 0; t < g.T; t++) for (let k = 0; k < 3; k++) if ((g.mask[t]! >> k) & 1) { if (g.kind[t] === KIND_RING) ringAtoms++; else standardAtoms++; }
assert.equal(BigInt(standardAtoms), 3n * (9n * (3n ** 5n - 1n) / 2n + rollTargets(5) + 4n * coarser), 'Standard atoms differ from M_5');
assert.equal(ringAtoms, catalogReport.additionalAtoms);
const orbits = geoOrbits(g); log(`${orbits.orbits.length} orbits`);
assert(orbits.orbits.every((o) => o.length >= 5), 'Every orbit needs at least five sites');
const inc = geoIncidence(g);
const targetIndex = new Map(g.ids.map((id, t) => [`${g.kind[t] === KIND_FRAME ? 'f' : 'e'}:${id}`, t]));
const atomOf = (id: string): number => {
  const cut = id.lastIndexOf(':'); const t = targetIndex.get(id.slice(0, cut)); const k = [90, -90, 180].indexOf(Number(id.slice(cut + 1)));
  assert(t !== undefined && k >= 0 && (g.mask[t]! >> k) & 1, `Unknown or illegal atom ${id}`); return 3 * t! + k;
};
const supportUnion = (word: number[]) => new Set(word.flatMap((a) => [...geoSites(g, (a / 3) | 0)]));
const sig = new GeoSignature(g, orbits); sig.build(log);
const imageOrder = sig.imageOrder(); log(`|V| = 2^${imageOrder.toString(2).length - 1}, rows re-realised`);
// Every generator image lies in V (all quarter-turn powers follow).
for (let t = 0; t < g.T; t++) sig.reduce(sig.atomSignature((g.mask[t]! & 1) ? 3 * t : 3 * t + 2).four);
log('every generator image reduces to zero in V');

const generatorOf = (t: number): number => (g.mask[t]! & 1) ? 3 * t : 3 * t + 2;
const apply = (a: number, s: number): number => { const t = (a / 3) | 0; return geoContains(g, t, s) ? geoDest(g, t, a - 3 * t, s) : s; };
const connected = (orbit: number, triple: number[]): boolean => {
  const parent = new Map<number, number>();
  const root = (s: number): number => { let r = s; while ((parent.get(r) ?? r) !== r) r = parent.get(r)!; let c = s; while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; } return r; };
  const queue: Array<[number, number]> = [];
  const join = (a: number, b: number): void => { const x = root(a), y = root(b); if (x === y) return; parent.set(x, y); queue.push([a, b]); };
  join(triple[0]!, triple[1]!); join(triple[0]!, triple[2]!);
  for (let head = 0; head < queue.length; head++) {
    const [a, b] = queue[head]!; const seen = new Set<number>();
    const visit = (t: number): void => { if (seen.has(t)) return; seen.add(t); const k = generatorOf(t); join(apply(k, a), apply(k, b)); };
    forTargetsAt(g, inc, a, visit); forTargetsAt(g, inc, b, visit);
  }
  return queue.length === orbits.orbits[orbit]!.length - 1;
};

const chain = new GeoChain(g, orbits, inc);
const cycleOf = new Map<number, number[]>();
let maxCycleWord = 0;
for (const record of data.tools) {
  const word = record.word.map(atomOf); const action = geoActionOver(g, word, supportUnion(word));
  assert.equal(action.size, 3, `Orbit ${record.orbit}: tool is not supported on three sites`);
  assert([...action].every(([s, [t]]) => s !== t && orbits.orbitOf[s] === record.orbit), `Orbit ${record.orbit}: tool is not a 3-cycle in its orbit`);
  assert.equal(sig.wordSignature(word).size, 0, `Orbit ${record.orbit}: tool has nonzero Psi`);
  const [x] = action.keys(); const y = action.get(x!)![0]; const z = action.get(y)![0];
  assert(connected(record.orbit, [x!, y, z]), `Orbit ${record.orbit}: normal closure is not connected`);
  rebasedCycle(g, chain, record.orbit, word);
  cycleOf.set(record.orbit, word); maxCycleWord = Math.max(maxCycleWord, word.length);
}
assert.equal(cycleOf.size, orbits.orbits.length, 'Some orbit lacks a pure 3-cycle');
log(`all ${cycleOf.size} cycles pure, Psi-free, normally connected; every orbit has a transitive stabilizer chain`);
const kinds = new Map<number, Set<string>>();
for (const record of data.pairTwisters) {
  const word = record.word.map(atomOf); const action = geoActionOver(g, word, supportUnion(word));
  assert.equal(action.size, 2); assert([...action].every(([s, [t]]) => s === t && orbits.orbitOf[s] === record.orbit), `Orbit ${record.orbit}: twister moves a site`);
  assert.equal(sig.wordSignature(word).size, 0, `Orbit ${record.orbit}: twister has nonzero Psi`);
  const [s, [, r]] = action.entries().next().value!; const h = orbits.freedom[record.orbit]!; const tau = localRotation(orbits.ref, s, s, r);
  if (record.kind === 'C3') assert.equal(rotationOrder(tau), 3);
  else if (record.kind === 'C4') assert.equal(rotationOrder(tau), 4);
  else { const q = h.find((e) => rotationOrder(e) === 4)!; assert(![0, q, rotMul[q]![q]!, rotInv[q]!].includes(tau), 'flip lies in the cyclic part'); }
  const set = kinds.get(record.orbit) ?? new Set<string>(); set.add(record.kind); kinds.set(record.orbit, set);
}
for (let o = 0; o < orbits.orbits.length; o++) {
  const h = orbits.freedom[o]!.length; assert([1, 3, 4, 8].includes(h), `Orbit ${o}: holonomy order ${h}`);
  for (const kind of h === 1 ? [] : h === 3 ? ['C3'] : h === 4 ? ['C4'] : ['C4', 'flip']) assert(kinds.get(o)?.has(kind), `Orbit ${o} lacks ${kind}`);
}
log('orientation twisters verified');

// Exact |G| = |V| * prod_O (m!/2) |H|^m / |H^ab|.
const product = (lo: number, hi: number): bigint => { if (hi - lo < 32) { let p = 1n; for (let i = lo; i <= hi; i++) p *= BigInt(i); return p; } const mid = (lo + hi) >> 1; return product(lo, mid) * product(mid + 1, hi); };
const factors: bigint[] = [imageOrder];
for (let o = 0; o < orbits.orbits.length; o++) {
  const m = orbits.orbits[o]!.length, h = orbits.freedom[o]!.length, ab = h === 8 ? 4 : h;
  factors.push(product(3, m)); if (h > 1) factors.push(BigInt(h) ** BigInt(m) / BigInt(ab));
}
const tree = (xs: bigint[]): bigint => xs.length === 1 ? xs[0]! : tree(Array.from({ length: Math.ceil(xs.length / 2) }, (_, i) => xs[2 * i + 1] === undefined ? xs[2 * i]! : xs[2 * i]! * xs[2 * i + 1]!));
const order = tree(factors); const digits = order.toString(); log(`|G| has ${digits.length} digits`);
// Counting bound: no word of length <= d reaches all of G while the ball is smaller.
const M = BigInt(g.atoms); const ball = (d: number) => (M ** BigInt(d + 1) - 1n) / (M - 1n);
let d = Math.floor((digits.length - 1) / Math.log10(Number(M))) - 2;
while (ball(d) < order) d++;
while (d > 0 && ball(d - 1) >= order) d--;
assert(ball(d - 1) < order && ball(d) >= order);
log(`counting lower bound ${d}`);
const result = {
  level: 5, moveSystem: 'inner-square', completeGroupOrderCertificate: true, completeSolverCertificate: true,
  atoms: g.atoms, standardAtoms, additionalAtoms: ringAtoms, targets: g.T, orbits: orbits.orbits.length, maxOrbit: Math.max(...orbits.orbits.map((o) => o.length)),
  pureCycleOrbits: cycleOf.size, maxCycleWord, pairGenerators: data.pairTwisters.length, stabilizerChainSites: chain.visited,
  basis: { dimension4: sig.dimension4, dimension3: sig.dimension3, rows4: sig.basis4.size, imageOrderLog2: imageOrder.toString(2).length - 1, distinctGeneratorImages: sig.distinctSignatures },
  groupOrderDigits: digits.length, groupOrderSha256: createHash('sha256').update(digits).digest('hex'), countingDiameterLowerBound: d,
  catalogSha256: catalogReport.catalogSha256, toolDataSha256: createHash('sha256').update(readFileSync('packages/solver-core/src/algorithms/innerSquareToolsL5.json')).digest('hex'), ms: ms(),
};
writeFileSync('research/inner-square-expanded/out/certificate-L5.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
