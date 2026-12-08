/**
 * The radial enumeration must reproduce, target for target and angle for
 * angle, the exhaustive CCD audit (enumerate.ts) of every profile at levels
 * 2-4. Run: node --import tsx research/inner-square-expanded/level5/validate-radial.ts [maxLevel]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { cellsOfRadialTarget, enumerateRadialProfile, planeOccupancy } from './radial-catalog';

const maxLevel = Number(process.argv[2] ?? 4);
const report: unknown[] = [];
for (let level = 2; level <= maxLevel; level++) for (let pattern = 0; pattern < 2 ** level; pattern++) {
  const start = performance.now();
  const audited = JSON.parse(readFileSync(`research/inner-square-expanded/out/L${level}/profile-${pattern}.json`, 'utf8')) as
    { layer: number; targets: Array<{ pivot: number[]; cells: number[][]; angles: number[] }> };
  const radial = enumerateRadialProfile(level, pattern);
  if (radial.layer !== audited.layer) throw new Error('Layer mismatch');
  const occ = planeOccupancy(level, radial.layer);
  const key = (pivot: number[], cells: number[][]) => `${pivot.join(',')}|${cells.map((c) => c.join(',')).sort().join(';')}`;
  const expected = new Map(audited.targets.map((t) => [key(t.pivot, t.cells), [...t.angles].sort().join(',')]));
  const actual = new Map(radial.targets.map((t) => {
    const cells = cellsOfRadialTarget(level, occ, t);
    if (cells.length !== t.n) throw new Error('Radial cell count mismatch');
    return [key(t.pivot, cells), [...t.angles].sort().join(',')];
  }));
  for (const [k, angles] of expected) if (actual.get(k) !== angles) throw new Error(`L${level} p${pattern}: audited target missing or angle mismatch ${k.slice(0, 120)} ${angles} vs ${actual.get(k)}`);
  for (const k of actual.keys()) if (!expected.has(k)) throw new Error(`L${level} p${pattern}: radial target absent from audit ${k.slice(0, 120)}`);
  const record = { level, pattern, targets: radial.targets.length, ms: Math.round(performance.now() - start), maxUnionComponents: radial.maxUnionComponents };
  report.push(record); console.log(JSON.stringify(record));
}
mkdirSync('research/inner-square-expanded/out/L5', { recursive: true });
writeFileSync('research/inner-square-expanded/out/L5/radial-validation.json', JSON.stringify({ identicalToExhaustiveAudit: true, maxLevel, report }, null, 2) + '\n');
console.log('Radial enumeration reproduces every audited profile exactly.');
