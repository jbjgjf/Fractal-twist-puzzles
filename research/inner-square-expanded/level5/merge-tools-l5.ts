/** Merges sharded discovery output into out/L5/tools-L5.json. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
type Tools = { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> };
const merged: Tools = { tools: [], pairTwisters: [] }; const failures: unknown[] = [];
for (let i = 0; existsSync(`research/inner-square-expanded/out/L5/tools-L5.shard-${i}.json`); i++) {
  const part = JSON.parse(readFileSync(`research/inner-square-expanded/out/L5/tools-L5.shard-${i}.json`, 'utf8')) as Tools;
  merged.tools.push(...part.tools); merged.pairTwisters.push(...part.pairTwisters);
  failures.push(...JSON.parse(readFileSync(`research/inner-square-expanded/out/L5/find-tools-report.shard-${i}.json`, 'utf8')).failures);
}
merged.tools.sort((a, b) => a.orbit - b.orbit); merged.pairTwisters.sort((a, b) => a.orbit - b.orbit || a.kind.localeCompare(b.kind));
if (new Set(merged.tools.map((t) => t.orbit)).size !== merged.tools.length) throw new Error('Duplicate orbit tools');
writeFileSync('research/inner-square-expanded/out/L5/tools-L5.json', JSON.stringify(merged) + '\n');
writeFileSync('research/inner-square-expanded/out/L5/find-tools-report.json', JSON.stringify({ tools: merged.tools.length, pairTwisters: merged.pairTwisters.length, failures }, null, 1) + '\n');
console.log(JSON.stringify({ tools: merged.tools.length, pairTwisters: merged.pairTwisters.length, failures }));
