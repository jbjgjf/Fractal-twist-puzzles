/**
 * Removes the single-layer moves the `standard` system already has (the whole
 * scale-1 slice, X-axis cell rolls and one-cell-thick slabs) from the radial
 * profiles. Levels 3-4 must reproduce the shipped explicit catalog exactly;
 * level 5 is written in the compact ring form to
 * packages/engine/src/data/innerSquareCatalogL5.json.
 * Run: node --import tsx research/inner-square-expanded/level5/export-radial-catalog.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { generateExtensionTurnTargets } from '../../../packages/engine/src/turnTargets';
import { createPuzzleConfig, isMengerCell } from '../../../packages/engine/src/generateMenger';
import { cellsOfRadialTarget, enumerateRadialProfile, layerForPattern, planeOccupancy, type RadialProfile, type RadialTarget } from './radial-catalog';

const signature = (pivot: readonly number[], cells: ReadonlyArray<readonly number[]>) =>
  `${pivot.join(',')}|${cells.map((c) => c.join(',')).sort().join(';')}`;

/** In-plane signatures of every standard target confined to the canonical X-layer. */
const standardSignatures = (level: number): Map<number, Set<string>> => {
  const config = createPuzzleConfig(level);
  const layers = new Map<number, Set<string>>();
  for (let pattern = 0; pattern < 2 ** level; pattern++) {
    const layer = layerForPattern(level, pattern);
    const occ = planeOccupancy(level, layer);
    const plane: number[][] = [];
    const E = config.extent, S = config.gridSize;
    for (let u = -E; u <= E; u++) for (let v = -E; v <= E; v++) if (occ[(u + E) * S + v + E]) plane.push([u, v]);
    layers.set(layer, new Set([signature([0, 0], plane)]));
  }
  for (const t of generateExtensionTurnTargets(level)) {
    if (t.axisName !== 'X' || t.scale !== 1 || !layers.has(t.pivot[0])) continue;
    const cells: number[][] = [];
    if (t.family === 'block') cells.push([t.pivot[1], t.pivot[2]]);
    else for (let u = t.pivot[1] - 1; u <= t.pivot[1] + 1; u++) for (let v = t.pivot[2] - 1; v <= t.pivot[2] + 1; v++)
      if (isMengerCell([t.pivot[0], u, v], config)) cells.push([u, v]);
    layers.get(t.pivot[0])!.add(signature([t.pivot[1], t.pivot[2]], cells));
  }
  return layers;
};

const additionalTargets = (level: number, profile: RadialProfile, standard: Set<string>): RadialTarget[] => {
  const occ = planeOccupancy(level, profile.layer);
  return profile.targets.filter((t) => !standard.has(signature(t.pivot, cellsOfRadialTarget(level, occ, t))));
};

const shipped = JSON.parse(readFileSync('packages/engine/src/data/innerSquareCatalog.json', 'utf8')) as
  Record<string, { profiles: Array<{ pattern: number; targets: Array<{ pivot: number[]; cells: number[][]; angles: number[] }> }> }>;
for (const level of [3, 4]) {
  const standard = standardSignatures(level);
  for (let pattern = 0; pattern < 2 ** level; pattern++) {
    const profile = enumerateRadialProfile(level, pattern);
    const occ = planeOccupancy(level, profile.layer);
    const mine = additionalTargets(level, profile, standard.get(profile.layer)!)
      .map((t) => `${signature(t.pivot, cellsOfRadialTarget(level, occ, t))}#${[...t.angles].sort()}`).sort();
    const theirs = shipped[level]!.profiles[pattern]!.targets.map((t) => `${signature(t.pivot, t.cells)}#${[...t.angles].sort()}`).sort();
    if (JSON.stringify(mine) !== JSON.stringify(theirs)) throw new Error(`L${level} p${pattern}: radial export differs from the shipped catalog`);
  }
  console.log(`L${level}: radial export equals the shipped exhaustive catalog`);
}

const level = 5;
const standard = standardSignatures(level);
const profiles = [];
let targets = 0, atoms = 0, halfOnly = 0, cells = 0, maxCells = 0;
for (let pattern = 0; pattern < 2 ** level; pattern++) {
  const profile = JSON.parse(readFileSync(`research/inner-square-expanded/out/L5/radial-profile-${pattern}.json`, 'utf8')) as RadialProfile & { sha256: string; complete: boolean };
  if (!profile.complete || profile.sha256 !== createHash('sha256').update(JSON.stringify(profile.targets)).digest('hex')) throw new Error(`Stale profile ${pattern}`);
  const extra = additionalTargets(level, profile, standard.get(profile.layer)!);
  const removed = profile.targets.length - extra.length;
  const layers = 2 ** [...pattern.toString(2)].filter((b) => b === '1').length;
  targets += 3 * layers * extra.length;
  atoms += 3 * layers * extra.reduce((n, t) => n + t.angles.length, 0);
  halfOnly += 3 * layers * extra.filter((t) => t.angles.length === 1).length;
  cells += 3 * layers * extra.reduce((n, t) => n + t.n, 0);
  maxCells = Math.max(maxCells, ...extra.map((t) => t.n));
  profiles.push({ pattern, targets: extra.map(({ pivot, rings, n, side, angles }) => ({ pivot, rings, n, side, angles })) });
  console.log(JSON.stringify({ pattern, layer: profile.layer, radialTargets: profile.targets.length, standardRemoved: removed, additional: extra.length }));
}
const catalog = { level, encoding: 'radial-rings', profiles };
const text = JSON.stringify(catalog);
writeFileSync('packages/engine/src/data/innerSquareCatalogL5.json', text + '\n');
const report = { level, complete: true, method: 'radial-interval lemma, validated against the level 2-4 exhaustive CCD audit',
  additionalTargets: targets, additionalAtoms: atoms, halfTurnOnlyTargets: halfOnly, selectedCellsOverTargets: cells, largestTarget: maxCells,
  catalogSha256: createHash('sha256').update(text).digest('hex') };
writeFileSync('research/inner-square-expanded/out/L5/catalog-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
