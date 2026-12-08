/**
 * The typed-array GeoGroup must agree with the engine-validated SparseGroup at
 * levels 3 and 4 in both systems: same site order, same legal atoms (ids,
 * every selected-site destination and rotation), same orbits and the same
 * point holonomy order per orbit.
 * Run: node --max-old-space-size=12000 --import tsx research/inner-square-expanded/level5/geo-group-audit.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { getCachedSparseGroup, orientationFrames } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { buildGeoGroup, geoOrbits, geoSites, geoDest, geoAtomId, atomRot, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';

const catalog = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalog.json', 'utf8')) as Record<string, RingCatalog>;
const report = [];
for (const level of [3, 4]) for (const system of ['standard', 'inner-square'] as const) {
  const sparse = getCachedSparseGroup(level, system);
  const geo = buildGeoGroup(level, system, catalog[level]);
  if (geo.N !== sparse.N || sparse.sites.some((p, i) => p[0] !== geo.x[i] || p[1] !== geo.y[i] || p[2] !== geo.z[i])) throw new Error('Site order differs');
  const ids = new Set<string>();
  let entries = 0;
  for (let t = 0; t < geo.T; t++) for (let k = 0; k < 3; k++) {
    if (!((geo.mask[t]! >> k) & 1)) continue;
    const a = 3 * t + k; const id = geoAtomId(geo, a); ids.add(id);
    const atom = sparse.atomById.get(id);
    if (!atom) throw new Error(`L${level} ${system}: GeoGroup atom ${id} is not engine-legal`);
    if (atom.rot !== atomRot(geo, a)) throw new Error(`${id}: rotation differs`);
    const sites = geoSites(geo, t);
    if (sites.length !== atom.map.size) throw new Error(`${id}: support differs`);
    for (const s of sites) { if (atom.map.get(s) !== geoDest(geo, t, k, s)) throw new Error(`${id}: destination of ${s} differs`); entries++; }
  }
  for (const atom of sparse.atoms) if (!ids.has(atom.id)) throw new Error(`L${level} ${system}: engine atom ${atom.id} missing from GeoGroup`);
  const orbits = geoOrbits(geo);
  if (orbits.orbits.length !== sparse.orbits.length) throw new Error('Orbit count differs');
  const frames = orientationFrames(sparse);
  sparse.orbits.forEach((sites, o) => {
    const mine = orbits.orbits[o]!;
    if (mine.length !== sites.length || sites.some((s, i) => mine[i] !== s)) throw new Error(`Orbit ${o} differs`);
    if (orbits.freedom[o]!.length !== frames[o]!.freedom.length) throw new Error(`Orbit ${o} holonomy order differs`);
  });
  const record = { level, system, atoms: geo.atoms, targets: geo.T, entries, orbits: orbits.orbits.length };
  report.push(record); console.log(JSON.stringify(record));
}
writeFileSync('research/inner-square-expanded/out/L5/geo-group-audit.json', JSON.stringify({ agreesWithSparseGroup: true, report }, null, 2) + '\n');
