/**
 * Disk cache of the Level 5 GeoGroup (typed arrays + target ids). The cache is
 * keyed by the SHA-256 of the ring catalog and of mengerGeoGroup.ts, so a
 * changed catalog or builder always rebuilds. Not committed (see .gitignore).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildGeoGroup, type GeoGroup, type RingCatalog } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';

const dir = 'research/inner-square-expanded/out/L5/cache';
const arrays = ['x', 'y', 'z', 'lattice', 'kind', 'axis', 'mask', 'P', 'start', 'len', 'lo', 'hi', 'sel'] as const;
export const catalogText = (): string => readFileSync('packages/engine/src/data/innerSquareCatalogL5.json', 'utf8');
export const loadL5Group = (log: (m: string) => void = console.log): GeoGroup => {
  const text = catalogText();
  const key = createHash('sha256').update(text).update(readFileSync('packages/solver-core/src/algorithms/mengerGeoGroup.ts')).digest('hex').slice(0, 16);
  const meta = `${dir}/${key}.json`;
  if (existsSync(meta)) {
    const header = JSON.parse(readFileSync(meta, 'utf8'));
    const buffer = readFileSync(`${dir}/${key}.bin`);
    const g: Record<string, unknown> = { ...header.scalars, ids: header.ids };
    let offset = 0;
    for (const [name, type, length] of header.layout as Array<[string, string, number]>) {
      const C = { Int16Array, Int32Array, Uint8Array }[type as 'Int16Array']!;
      const bytes = length * C.BYTES_PER_ELEMENT;
      g[name] = new C(buffer.buffer.slice(buffer.byteOffset + offset, buffer.byteOffset + offset + bytes));
      offset += bytes;
    }
    g.axisOrder = [0, 1, 2].map((a) => g[`axisOrder${a}`]);
    log(`Loaded cached L5 GeoGroup ${key}`);
    return g as unknown as GeoGroup;
  }
  const start = performance.now();
  const g = buildGeoGroup(5, 'inner-square', JSON.parse(text) as RingCatalog, (m) => log(`${m} ${Math.round(performance.now() - start)} ms`));
  mkdirSync(dir, { recursive: true });
  const named: Array<[string, Int16Array | Int32Array | Uint8Array]> = [...arrays.map((n) => [n, g[n]] as [string, Int16Array]), ...g.axisOrder.map((o, a) => [`axisOrder${a}`, o] as [string, Int32Array])];
  const layout = named.map(([n, arr]) => [n, arr.constructor.name, arr.length]);
  writeFileSync(`${dir}/${key}.bin`, Buffer.concat(named.map(([, arr]) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength))));
  writeFileSync(meta, JSON.stringify({ scalars: { level: g.level, S: g.S, E: g.E, N: g.N, T: g.T, atoms: g.atoms }, layout, ids: g.ids }));
  log(`Built and cached L5 GeoGroup ${key} in ${Math.round(performance.now() - start)} ms`);
  return g;
};
