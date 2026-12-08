/**
 * Transport cost per placement on large Level 5 orbits for several tree
 * weightings (moves and replayed selected cells per conjugated 3-cycle).
 * Run: node --max-old-space-size=16000 --import tsx research/inner-square-expanded/level5/transport-cost-l5.ts
 */
import { writeFileSync } from 'node:fs';
import { prepareLevel5 } from '../../../packages/solver-core/src/algorithms/innerSquareLevel5Solver';
import { GeoChain, rebasedCycle } from '../../../packages/solver-core/src/algorithms/mengerGeoReduction';
import { setGeoCostUnit } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
import { geoInverseWord } from '../../../packages/solver-core/src/algorithms/mengerGeoWord';

const ctx = await prepareLevel5();
const rows = [];
for (const unit of [1e9, 65536, 8192, 2048, 512]) {
  setGeoCostUnit(unit);
  for (const orbit of [109, 4095, 4363, 349]) {
    const chain = new GeoChain(ctx.g, ctx.orbits, ctx.inc); const t0 = performance.now();
    const based = rebasedCycle(ctx.g, chain, orbit, ctx.tools.cycles.get(orbit)!); const buildMs = performance.now() - t0;
    const sites = ctx.orbits.orbits[orbit]!; let seed = 7, moves = 0, cells = 0; const n = 300;
    const pick = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return sites[seed % sites.length]!; };
    for (let i = 0; i < n; i++) {
      const a = pick(); let b = pick(); while (b === a) b = pick(); let c = pick(); while (c === a || c === b) c = pick();
      const w = chain.transport(orbit, a, b, c); const word = [...geoInverseWord(w), ...based, ...w];
      moves += word.length; for (const x of word) cells += ctx.g.len[(x / 3) | 0]!;
    }
    const row = { unit, orbit, size: sites.length, movesPerPlacement: +(moves / n).toFixed(1), cellsPerPlacement: Math.round(cells / n), chainBuildMs: Math.round(buildMs) };
    rows.push(row); console.log(JSON.stringify(row));
  }
}
writeFileSync('research/inner-square-expanded/out/L5/transport-cost.json', JSON.stringify(rows, null, 1) + '\n');
