/**
 * Level 5 profiles by the radial enumeration (validated against the exhaustive
 * level 2-4 audits by validate-radial.ts). Writes out/L5/radial-profile-<p>.json.
 * Run: node --import tsx research/inner-square-expanded/level5/enumerate-l5.ts [pattern...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { enumerateRadialProfile } from './radial-catalog';

const level = 5;
const only = process.argv.slice(2).map(Number);
mkdirSync('research/inner-square-expanded/out/L5', { recursive: true });
for (let pattern = 0; pattern < 2 ** level; pattern++) {
  if (only.length && !only.includes(pattern)) continue;
  const start = performance.now();
  const profile = enumerateRadialProfile(level, pattern);
  const ms = performance.now() - start;
  const sha256 = createHash('sha256').update(JSON.stringify(profile.targets)).digest('hex');
  writeFileSync(`research/inner-square-expanded/out/L5/radial-profile-${pattern}.json`, JSON.stringify({ ...profile, complete: true, ms, sha256 }) + '\n');
  const quarter = profile.targets.filter((t) => t.angles.length === 3).length;
  console.log(JSON.stringify({ level, pattern, layer: profile.layer, planeCells: profile.planeCells, targets: profile.targets.length, quarter, halfOnly: profile.targets.length - quarter, maxUnionComponents: profile.maxUnionComponents, ms: Math.round(ms) }));
}
