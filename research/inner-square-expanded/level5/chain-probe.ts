/** Experiment: are G, G_x, G_{x,y} (atoms fixing the base points) transitive on each orbit? */
import { writeFileSync } from 'node:fs';
import { loadL5Group } from './geo-cache';
import { geoOrbits } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { geoIncidence, geoSiteTree } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
const t0 = performance.now();
const g = loadL5Group();
const orbits = geoOrbits(g); console.log('orbits', orbits.orbits.length, Math.round(performance.now() - t0));
const inc = geoIncidence(g); console.log('incidence', inc.tgt.length, Math.round(performance.now() - t0));
const pa = new Int32Array(g.N).fill(-1), aa = new Int32Array(g.N), da = new Uint16Array(g.N);
const pb = new Int32Array(g.N).fill(-1), ab = new Int32Array(g.N), db = new Uint16Array(g.N);
const pc = new Int32Array(g.N).fill(-1), ac = new Int32Array(g.N), dc = new Uint16Array(g.N);
const failures = []; const depthHist: Record<string, number> = {};
for (let o = 0; o < orbits.orbits.length; o++) {
  const sites = orbits.orbits[o]!; const m = sites.length;
  const x = sites[0]!;
  const A = geoSiteTree(g, inc, x, [], pa, aa, da);
  const y = A.sites[1]!; const B = geoSiteTree(g, inc, y, [x], pb, ab, db);
  const z = B.sites[1]!; const C = geoSiteTree(g, inc, z, [x, y], pc, ac, dc);
  const key = `${A.maxDepth}/${B.maxDepth}/${C.maxDepth}`; depthHist[key] = (depthHist[key] ?? 0) + 1;
  if (A.reached !== m || B.reached !== m - 1 || C.reached !== m - 2) failures.push({ o, m, A: A.reached, B: B.reached, C: C.reached });
  if (m > 20000 || o % 2000 === 0) console.log(JSON.stringify({ o, m, A: [A.reached, A.maxDepth], B: [B.reached, B.maxDepth], C: [C.reached, C.maxDepth], ms: Math.round(performance.now() - t0) }));
}
const summary = { orbits: orbits.orbits.length, failures: failures.length, failureSizes: failures.reduce((h: Record<string, number>, f) => { h[f.m] = (h[f.m] ?? 0) + 1; return h; }, {}), examples: failures.slice(0, 20), depthHist };
writeFileSync('research/inner-square-expanded/out/L5/chain-probe.json', JSON.stringify(summary, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 1).slice(0, 3000));
