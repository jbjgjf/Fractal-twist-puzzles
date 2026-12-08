/**
 * Joint signature image V for the GeoGroup. Level 4 must reproduce the
 * certified |V| of out/certificate-L4.json; level 5 writes out/L5/signature.json.
 * Run: node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/signature-l5.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildGeoGroup, geoOrbits, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { GeoSignature, expandCombination } from '../../../packages/solver-core/src/algorithms/mengerGeoSignature';
import { loadL5Group } from './geo-cache';

const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const explicit = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalog.json', 'utf8')) as Record<string, RingCatalog>;
const l4 = buildGeoGroup(4, 'inner-square', explicit[4]);
const sig4 = new GeoSignature(l4, geoOrbits(l4)); sig4.build();
const certified = JSON.parse(readFileSync('research/inner-square-expanded/out/certificate-L4.json', 'utf8')).basis.imageOrder;
if (sig4.imageOrder().toString() !== certified) throw new Error('Level 4 |V| differs from the certificate');
console.log(`L4 |V| reproduces the certificate (${sig4.basis4.size} rows) ${ms()} ms`);

const g = loadL5Group();
const orbits = geoOrbits(g); console.log(`orbits ${ms()} ms`);
const sig = new GeoSignature(g, orbits);
sig.build((m) => console.log(m, ms(), 'ms'));
const order = sig.imageOrder();
let pivots1 = 0, pivots2 = 0; for (const [p, row] of sig.basis4) (row.vector.get(p) === 1 ? pivots1++ : pivots2++);
// Expanded word lengths of the basis rows (SLP sizes).
let maxWord = 0, totalWord = 0;
for (const row of sig.basis4.values()) { const n = expandCombination(row.word).length; maxWord = Math.max(maxWord, n); totalWord += n; }
const log2 = order.toString(2).length - 1;
const result = { level: 5, dimension4: sig.dimension4, dimension3: sig.dimension3, rows4: sig.basis4.size, pivotsOrder4: pivots1, pivotsOrder2: pivots2,
  imageOrder: order.toString(), imageOrderLog2: log2, distinctGeneratorSignatures: sig.distinctSignatures, maxBasisWord: maxWord, totalBasisWords: totalWord, ms: ms() };
writeFileSync('research/inner-square-expanded/out/L5/signature.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
