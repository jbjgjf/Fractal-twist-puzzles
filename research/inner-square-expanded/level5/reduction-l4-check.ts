/**
 * Exercises the GeoGroup reduction (stabilizer-chain transport, exponent
 * normalisation, transported twists) at Level 4 with the certified Level 4
 * tool words, on seeded random-walk scrambles and on a directly constructed
 * state that disturbs every orbit.
 * Run: node --max-old-space-size=16000 --import tsx research/inner-square-expanded/level5/reduction-l4-check.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { rotMul } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { atomRot, buildGeoGroup, geoDest, geoOrbits, geoSites, KIND_FRAME, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { GEO_COST_UNIT, geoIncidence, setGeoCostUnit } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
const unitArg = process.argv.find((a) => a.startsWith('--unit='));
if (unitArg) setGeoCostUnit(Number(unitArg.slice(7)));
const onlyArg = process.argv.find((a) => a.startsWith('--cases='))?.slice(8);
import { GeoSignature } from '../../../packages/solver-core/src/algorithms/mengerGeoSignature';
import { GeoChain, reduceGeoState, type GeoToolData } from '../../../packages/solver-core/src/algorithms/mengerGeoReduction';

const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const explicit = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalog.json', 'utf8')) as Record<string, RingCatalog>;
const g = buildGeoGroup(4, 'inner-square', explicit[4]);
const orbits = geoOrbits(g); const inc = geoIncidence(g); const sig = new GeoSignature(g, orbits); sig.build();
const shipped = JSON.parse(readFileSync('packages/solver-core/src/algorithms/innerSquareTools.json', 'utf8'))[4] as
  { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> };
const index = new Map(g.ids.map((id, t) => [`${g.kind[t] === KIND_FRAME ? 'f' : 'e'}:${id}`, t]));
const atomOf = (id: string) => { const cut = id.lastIndexOf(':'); return 3 * index.get(id.slice(0, cut))! + [90, -90, 180].indexOf(Number(id.slice(cut + 1))); };
const tools: GeoToolData = { cycles: new Map(shipped.tools.map((t) => [t.orbit, t.word.map(atomOf)])), twisters: new Map() };
for (const r of shipped.pairTwisters) { const m = tools.twisters.get(r.orbit) ?? new Map(); m.set(r.kind, r.word.map(atomOf)); tools.twisters.set(r.orbit, m); }
const chain = new GeoChain(g, orbits, inc);
console.log(`L4 context ${ms()} ms`);

const legal: number[] = []; for (let t = 0; t < g.T; t++) for (let k = 0; k < 3; k++) if ((g.mask[t]! >> k) & 1) legal.push(3 * t + k);
const scramble = (seed: number, length: number) => {
  let s = seed >>> 0 || 1; const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const siteOf = Int32Array.from({ length: g.N }, (_, i) => i), rotation = new Uint8Array(g.N), pieceAt = siteOf.slice();
  for (let i = 0; i < length; i++) {
    const a = legal[Math.floor(rand() * legal.length)]!; const t = (a / 3) | 0, k = a - 3 * t; const mul = rotMul[atomRot(g, a)]!;
    const sites = geoSites(g, t); const pieces = Array.from(sites, (x) => pieceAt[x]!);
    sites.forEach((x, j) => { const d = geoDest(g, t, k, x); const p = pieces[j]!; pieceAt[d] = p; siteOf[p] = d; rotation[p] = mul[rotation[p]!]!; });
  }
  return { siteOf, rotation };
};
const report = [];
const cases = onlyArg ? onlyArg.split(',').map((c) => c.split(':').map(Number) as [number, number]) : [[1, 20], [2, 20], [3, 200], [4, 1000]] as Array<[number, number]>;
for (const [seed, length] of cases) {
  const start = performance.now();
  const input = scramble(seed, length);
  const displaced = input.siteOf.reduce((n, x, p) => n + (x !== p ? 1 : 0), 0);
  const result = reduceGeoState(g, orbits, sig, chain, tools, input);
  const record = { costUnit: GEO_COST_UNIT, seed, length, displaced, moves: result.atoms.length, placements: result.placements, twists: result.twists, normalization: result.normalization, selectedEntries: result.selectedEntries, ms: Math.round(performance.now() - start) };
  report.push(record); console.log(JSON.stringify(record));
}
if (!onlyArg) writeFileSync('research/inner-square-expanded/out/L5/reduction-l4-check.json', JSON.stringify({ level: 4, toolSource: 'certified Level 4 tools', report }, null, 2) + '\n');
