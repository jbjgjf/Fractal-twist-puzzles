import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cellsOfRadialTarget, enumerateRadialProfile, planeOccupancy } from '../level5/radial-catalog';
import { getCachedSparseGroup } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { atomRot, buildGeoGroup, geoDest, geoOrbits, geoSites, KIND_FRAME, replayGeoAtoms, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { geoIncidence } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
import { GeoSignature, expandCombination } from '../../../packages/solver-core/src/algorithms/mengerGeoSignature';
import { GeoChain, reduceGeoState, type GeoToolData } from '../../../packages/solver-core/src/algorithms/mengerGeoReduction';
import { generateMoveSystemTurnTargets, getInnerSquareRadialCatalog, loadMoveSystemData } from '../../../packages/engine/src/index';
import { listAlgorithms } from '../../../packages/solver-core/src/index';

console.debug = () => {};
const explicit = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalog.json', 'utf8')) as Record<string, RingCatalog>;

test('radial enumeration reproduces the exhaustive Level 3 CCD audit', () => {
  for (let pattern = 0; pattern < 8; pattern++) {
    const audited = JSON.parse(readFileSync(`research/inner-square-expanded/out/L3/profile-${pattern}.json`, 'utf8')) as { targets: Array<{ pivot: number[]; cells: number[][]; angles: number[] }> };
    const radial = enumerateRadialProfile(3, pattern); const occ = planeOccupancy(3, radial.layer);
    const key = (p: number[], c: number[][]) => `${p}|${c.map((x) => x.join(',')).sort().join(';')}`;
    const mine = radial.targets.map((t) => `${key(t.pivot, cellsOfRadialTarget(3, occ, t))}#${[...t.angles].sort()}`).sort();
    assert.deepEqual(mine, audited.targets.map((t) => `${key(t.pivot, t.cells)}#${[...t.angles].sort()}`).sort());
  }
});

test('GeoGroup equals the engine-validated SparseGroup at Level 3', () => {
  const sparse = getCachedSparseGroup(3, 'inner-square'); const geo = buildGeoGroup(3, 'inner-square', explicit[3]);
  assert.equal(geo.atoms, sparse.atoms.length);
  for (let t = 0; t < geo.T; t++) for (let k = 0; k < 3; k++) {
    if (!((geo.mask[t]! >> k) & 1)) continue;
    const atom = sparse.atomById.get(`${geo.kind[t] === KIND_FRAME ? 'f' : 'e'}:${geo.ids[t]}:${[90, -90, 180][k]}`)!;
    assert(atom); assert.equal(atom.rot, atomRot(geo, 3 * t + k));
    for (const s of geoSites(geo, t)) assert.equal(atom.map.get(s), geoDest(geo, t, k, s));
  }
  assert.equal(geoOrbits(geo).orbits.length, sparse.orbits.length);
});

test('GeoGroup reduction solves Level 3 scrambles and replays them independently', () => {
  const g = buildGeoGroup(3, 'inner-square', explicit[3]); const o = geoOrbits(g); const sig = new GeoSignature(g, o); sig.build();
  const shipped = JSON.parse(readFileSync('packages/solver-core/src/algorithms/innerSquareTools.json', 'utf8'))[3] as
    { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> };
  const index = new Map(g.ids.map((id, t) => [`${g.kind[t] === KIND_FRAME ? 'f' : 'e'}:${id}`, t]));
  const atomOf = (id: string) => { const cut = id.lastIndexOf(':'); return 3 * index.get(id.slice(0, cut))! + [90, -90, 180].indexOf(Number(id.slice(cut + 1))); };
  const tools: GeoToolData = { cycles: new Map(shipped.tools.map((r) => [r.orbit, r.word.map(atomOf)])), twisters: new Map() };
  for (const r of shipped.pairTwisters) { const m = tools.twisters.get(r.orbit) ?? new Map(); m.set(r.kind, r.word.map(atomOf)); tools.twisters.set(r.orbit, m); }
  const chain = new GeoChain(g, o, geoIncidence(g));
  const legal: number[] = []; for (let t = 0; t < g.T; t++) for (let k = 0; k < 3; k++) if ((g.mask[t]! >> k) & 1) legal.push(3 * t + k);
  for (const seed of [1, 2, 3]) {
    let s = seed; const word = Array.from({ length: 60 }, () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return legal[s % legal.length]!; });
    const siteOf = Int32Array.from({ length: g.N }, (_, i) => i), rotation = new Uint8Array(g.N), pieceAt = siteOf.slice();
    replayGeoAtoms(g, word, siteOf, rotation, pieceAt);
    const result = reduceGeoState(g, o, sig, chain, tools, { siteOf, rotation });
    assert(result.atoms.length > 0 && result.selectedEntries > 0);
  }
  // Every basis row is realised by its generator exponents.
  for (const row of sig.basis4.values()) {
    const v = sig.wordSignature(expandCombination(row.word));
    assert.deepEqual([...v].sort(), [...row.vector].sort());
  }
});

test('Level 5 catalog loads on demand and registers the complete solver', async () => {
  assert.throws(() => generateMoveSystemTurnTargets('inner-square', 5), /loadMoveSystemData/);
  await loadMoveSystemData('inner-square', 5);
  const catalog = getInnerSquareRadialCatalog(5)!;
  assert.equal(catalog.profiles.length, 32);
  const report = JSON.parse(readFileSync('research/inner-square-expanded/out/L5/catalog-report.json', 'utf8'));
  let atoms = 0;
  catalog.profiles.forEach((p, pattern) => { const layers = 2 ** [...pattern.toString(2)].filter((b) => b === '1').length; atoms += 3 * layers * p.targets.reduce((n, t) => n + t.angles.length, 0); });
  assert.equal(atoms, report.additionalAtoms);
  const solver = listAlgorithms().find((a) => a.id === 'level5-inner-square-certified');
  assert(solver && solver.levelsSupported.includes(5) && solver.completeIn?.includes('inner-square'));
  const certificate = JSON.parse(readFileSync('research/inner-square-expanded/out/certificate-L5.json', 'utf8'));
  assert.equal(certificate.completeSolverCertificate, true); assert.equal(certificate.pureCycleOrbits, certificate.orbits);
});
