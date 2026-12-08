/**
 * Level 5 position orbits, point holonomy and old->new orbit merging for the
 * standard and inner-square systems. Writes out/L5/census.json.
 * Run: node --max-old-space-size=16000 --import tsx research/inner-square-expanded/level5/census-l5.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildGeoGroup, geoOrbits, KIND_BLOCK, KIND_FRAME, KIND_SLAB, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
// M_n of research/level4/level-n-formula.ts (inlined: that script has side effects).
const rollTargets = (n: number): bigint => (100n * 20n ** BigInt(n - 1) + 272n * 8n ** BigInt(n - 1) + 648n * 3n ** BigInt(n - 1)) / 85n;
const legalMoveAtoms = (n: number): bigint => {
  let coarser = 0n; for (let d = 1; d < n; d++) coarser += rollTargets(d);
  return 3n * (9n * (3n ** BigInt(n) - 1n) / 2n + rollTargets(n) + 4n * coarser);
};

const level = 5;
const catalog = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalogL5.json', 'utf8')) as RingCatalog;
const t0 = performance.now();
const group = buildGeoGroup(level, 'inner-square', catalog, (m) => console.log(m, Math.round(performance.now() - t0), 'ms'));
let standardAtoms = 0;
for (let t = 0; t < group.T; t++) if (group.kind[t] !== 3) for (let k = 0; k < 3; k++) if ((group.mask[t]! >> k) & 1) standardAtoms++;
if (BigInt(standardAtoms) !== legalMoveAtoms(level)) throw new Error(`Standard atom count ${standardAtoms} differs from M_5`);
console.log(`atoms ${group.atoms} (standard ${standardAtoms} = M_5), sel entries ${group.sel.length}`, Math.round(performance.now() - t0), 'ms');
const old = geoOrbits(group, new Set([KIND_FRAME, KIND_BLOCK, KIND_SLAB]));
console.log(`standard orbits ${old.orbits.length}`, Math.round(performance.now() - t0), 'ms');
const expanded = geoOrbits(group);
console.log(`inner-square orbits ${expanded.orbits.length}`, Math.round(performance.now() - t0), 'ms');
const histogram = (sizes: number[]) => { const h: Record<string, number> = {}; for (const s of sizes) h[s] = (h[s] ?? 0) + 1; return h; };
const merged = expanded.orbits.map((sites, o) => ({ orbit: o, size: sites.length, freedom: expanded.freedom[o]!.length, oldOrbits: new Set([...sites].map((s) => old.orbitOf[s]!)).size }));
const result = {
  level, atoms: group.atoms, standardAtoms, targets: group.T, selectedEntries: group.sel.length,
  standard: { orbits: old.orbits.length, maxOrbit: Math.max(...old.orbits.map((o) => o.length)), sizes: histogram(old.orbits.map((o) => o.length)), freedoms: histogram(old.freedom.map((f) => f.length)) },
  innerSquare: { orbits: expanded.orbits.length, maxOrbit: Math.max(...merged.map((o) => o.size)), sizes: histogram(merged.map((o) => o.size)), freedoms: histogram(merged.map((o) => o.freedom)),
    maxOldOrbitsPerOrbit: Math.max(...merged.map((o) => o.oldOrbits)) },
  merged,
};
writeFileSync('research/inner-square-expanded/out/L5/census.json', JSON.stringify(result) + '\n');
console.log(JSON.stringify({ ...result, merged: undefined }, null, 1));
console.log('heap MB', Math.round(process.memoryUsage().heapUsed / 1e6), 'rss MB', Math.round(process.memoryUsage().rss / 1e6));
