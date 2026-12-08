/**
 * Discovery of the Level 5 tool data. Budgets here only bound discovery;
 * certify-l5.ts re-checks every stored word from scratch.
 *
 * Positions: if two words A and B have supports meeting in exactly one site
 * that both move, A B A^-1 B^-1 is a pure 3-cycle with Psi = 0. A and B are
 * atoms where possible, else A = a b a^-1 (support a^-1(supp b)) — the
 * classic corner commutator [R U R', D], needed where only slices move cells.
 * Orientation: a position-fixing twist X meeting a word Y in one site p that
 * Y moves gives the two-site twist X Y X^-1 Y^-1. X is an in-place atom
 * turn, or the quotient of two pure 3-cycles with equal permutations.
 * Run: node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/find-tools-l5.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadL5Group } from './geo-cache';
import { rotMul, rotInv } from '../../../packages/solver-core/src/algorithms/mengerSparseGroup';
import { geoAtomId, geoContains, geoDest, geoOrbits, geoSites, inverseGeoAtom, KIND_FRAME } from '../../../packages/solver-core/src/algorithms/mengerGeoGroup';
import { forTargetsAt, geoIncidence } from '../../../packages/solver-core/src/algorithms/mengerGeoTransport';
import { GeoChain, rebasedCycle } from '../../../packages/solver-core/src/algorithms/mengerGeoReduction';
import { geoActionOver, geoInverseWord, localRotation, rotationOrder, type GeoAction } from '../../../packages/solver-core/src/algorithms/mengerGeoWord';

const t0 = performance.now();
const ms = () => Math.round(performance.now() - t0);
const g = loadL5Group();
const orbits = geoOrbits(g); console.log(`orbits ${orbits.orbits.length} ${ms()} ms`);
const inc = geoIncidence(g); console.log(`incidence ${ms()} ms`);

const generatorOf = (t: number): number => (g.mask[t]! & 1) ? 3 * t : 3 * t + 2;
const legalAngles = (t: number): number[] => [0, 1, 2].filter((k) => (g.mask[t]! >> k) & 1).map((k) => 3 * t + k);
const apply = (a: number, s: number): number => { const t = (a / 3) | 0; return geoContains(g, t, s) ? geoDest(g, t, a - 3 * t, s) : s; };
const trace = (word: number[], s: number): number => { for (const a of word) s = apply(a, s); return s; };
const targetsAt = (s: number): number[] => { const out: number[] = []; forTargetsAt(g, inc, s, (t) => out.push(t)); return out.sort((a, b) => g.len[a]! - g.len[b]!); };
/** Support of a word = sites whose position or orientation it may change (union of selections, pulled back). */
const supportOfAtom = (a: number): Int32Array => geoSites(g, (a / 3) | 0);
const actionOf = (word: number[], support: Iterable<number>): GeoAction => geoActionOver(g, word, support);

/** |supp(c) ∩ X| for X given as an iterable of sites, capped at 2. */
const meet = (sites: Iterable<number>, c: number): number[] => {
  const out: number[] = []; const t = (c / 3) | 0;
  for (const s of sites) if (geoContains(g, t, s)) { out.push(s); if (out.length > 1) break; }
  return out;
};
const isThreeCycle = (action: GeoAction, orbit: number): boolean =>
  action.size === 3 && [...action].every(([s, [t]]) => s !== t && orbits.orbitOf[s] === orbit);

const findCycle = (orbit: number): number[] | undefined => {
  const sites = orbits.orbits[orbit]!;
  const step = Math.max(1, Math.floor(sites.length / 32));
  // (1) atom pairs meeting in one moved site.
  for (let i = 0; i < sites.length; i += step) {
    const p = sites[i]!;
    const local = targetsAt(p).filter((t) => g.kind[t] !== KIND_FRAME && g.len[t]! <= 4096);
    for (let x = 0; x < local.length; x++) for (let y = x + 1; y < local.length; y++) {
      const a = legalAngles(local[x]!).find((u) => apply(u, p) !== p), c = legalAngles(local[y]!).find((u) => apply(u, p) !== p);
      if (a === undefined || c === undefined) continue;
      const common = meet(supportOfAtom(a), c);
      if (common.length !== 1) continue;
      const word = [a, c, inverseGeoAtom(a), inverseGeoAtom(c)];
      if (isThreeCycle(actionOf(word, new Set([...supportOfAtom(a), ...supportOfAtom(c)])), orbit)) return word;
    }
  }
  return undefined;
};

/**
 * Thorough fallback: A = a b a^-1 against c over every target of up to
 * `cap` cells (slices included), with a site bitmap for the intersections.
 */
const mark = new Uint8Array(g.N);
const findCycleThorough = (orbit: number, cap = 40000): number[] | undefined => {
  const sites = orbits.orbits[orbit]!;
  const step = Math.max(1, Math.floor(sites.length / 16));
  for (let i = 0; i < sites.length; i += step) {
    const p = sites[i]!;
    const atP = targetsAt(p).filter((t) => g.len[t]! <= cap);
    for (const ta of atP) for (const a of legalAngles(ta)) {
      const q = apply(a, p); const ainv = inverseGeoAtom(a);
      for (const tb of targetsAt(q).filter((t) => g.len[t]! <= cap)) for (const b of legalAngles(tb)) {
        if (apply(b, q) === q) continue;
        const pulled = Array.from(geoSites(g, tb), (s) => apply(ainv, s));
        for (const s of pulled) mark[s] = 1;
        try {
          for (const tc of atP) {
            if (tc === ta) continue;
            let common = 0; const sel = geoSites(g, tc);
            if (pulled.length <= sel.length) { for (const s of pulled) if (geoContains(g, tc, s) && ++common > 1) break; }
            else for (const s of sel) if (mark[s] && ++common > 1) break;
            if (common !== 1) continue;
            for (const c of legalAngles(tc)) {
              if (apply(c, p) === p) continue;
              const A = [a, b, ainv]; const word = [...A, c, ...geoInverseWord(A), inverseGeoAtom(c)];
              if (isThreeCycle(actionOf(word, new Set([...pulled, ...geoSites(g, tc)])), orbit)) return word;
            }
          }
        } finally { for (const s of pulled) mark[s] = 0; }
      }
    }
  }
  return undefined;
};

/** The finest G-invariant equivalence containing the tool's support pairs must be the whole orbit. */
const normalClosureConnected = (orbit: number, triple: number[]): boolean => {
  const parent = new Map<number, number>();
  const root = (s: number): number => { let r = s; while ((parent.get(r) ?? r) !== r) r = parent.get(r)!; let c = s; while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; } return r; };
  const queue: Array<[number, number]> = [];
  const join = (a: number, b: number): void => { const x = root(a), y = root(b); if (x === y) return; parent.set(x, y); queue.push([a, b]); };
  join(triple[0]!, triple[1]!); join(triple[0]!, triple[2]!);
  for (let head = 0; head < queue.length; head++) {
    const [a, b] = queue[head]!; const seen = new Set<number>();
    const visit = (t: number): void => { if (seen.has(t)) return; seen.add(t); const k = generatorOf(t); join(apply(k, a), apply(k, b)); };
    forTargetsAt(g, inc, a, visit); forTargetsAt(g, inc, b, visit);
  }
  return queue.length === orbits.orbits[orbit]!.length - 1;
};

const kindOf = (orbit: number, action: GeoAction): string | undefined => {
  if (action.size !== 2 || [...action].some(([s, [t]]) => s !== t || orbits.orbitOf[s] !== orbit)) return undefined;
  const [s, [, r]] = action.entries().next().value!;
  const h = orbits.freedom[orbit]!; const tau = localRotation(orbits.ref, s, s, r);
  if (h.length === 3 && rotationOrder(tau) === 3) return 'C3';
  if (rotationOrder(tau) === 4) return 'C4';
  if (h.length === 8) {
    const q = h.find((e) => rotationOrder(e) === 4)!;
    if (![0, q, rotMul[q]![q]!, rotInv[q]!].includes(tau)) return 'flip';
  }
  return undefined;
};

/** [X, Y] for atoms Y moving a focus site p and meeting the twist support only at p. */
const isolate = (orbit: number, X: number[], twist: Set<number>, focus: Iterable<number>, needed: string[], found: Map<string, number[]>): void => {
  // All targets, smallest first: base sites are neighbours, so small atoms often meet several of them.
  for (const p of focus) for (const t of targetsAt(p)) for (const y of legalAngles(t)) {
    if (apply(y, p) === p) continue;
    const sel = geoSites(g, t); let common = 0;
    if (twist.size <= sel.length) { for (const s of twist) if (geoContains(g, t, s) && ++common > 1) break; }
    else for (const s of sel) if (twist.has(s) && ++common > 1) break;
    if (common !== 1) continue;
    const word = [...X, y, ...geoInverseWord(X), inverseGeoAtom(y)];
    const kind = kindOf(orbit, actionOf(word, new Set([p, ...geoActionOver(g, [inverseGeoAtom(y)], [p]).keys(), apply(inverseGeoAtom(y), p), apply(y, p)])));
    if (kind && needed.includes(kind) && !found.has(kind)) found.set(kind, word);
    if (needed.every((k) => found.has(k))) return;
  }
};

const findTwisters = (orbit: number, cycle: number[], needed: string[], thorough = false, quotients = true): Map<string, number[]> => {
  const found = new Map<string, number[]>();
  const sites = orbits.orbits[orbit]!;
  // (1) In-place turns: X = one atom turning p in place.
  const step = thorough ? 1 : Math.max(1, Math.floor(sites.length / 256));
  for (let i = 0; i < sites.length && !needed.every((k) => found.has(k)); i += step) {
    const p = sites[i]!;
    for (const t of targetsAt(p)) {
      if (g.len[t]! > (thorough ? 40000 : 4096)) continue;
      for (const r of legalAngles(t)) {
        if (apply(r, p) !== p) continue;
        isolate(orbit, [r], new Set(supportOfAtom(r)), [p], needed, found);
        if (needed.every((k) => found.has(k))) return found;
      }
    }
  }
  if (!quotients) return found;
  // (2) Quotients of equal-permutation conjugates of the cycle (pure, Psi = 0).
  const baseSupport = [...actionOf(cycle, new Set(cycle.flatMap((a) => [...supportOfAtom(a)]))).keys()];
  const pool: Array<{ word: number[]; support: number[]; key: string }> = [];
  const byKey = new Map<string, number>();
  const keyOf = (word: number[], support: number[]) => [...actionOf(word, support)].map(([s, [t]]) => `${s}>${t}`).sort().join(';');
  pool.push({ word: cycle, support: baseSupport, key: keyOf(cycle, baseSupport) }); byKey.set(pool[0]!.key, 0);
  for (let head = 0; head < pool.length && pool.length < 3000 && !needed.every((k) => found.has(k)); head++) {
    const tool = pool[head]!;
    for (const s of tool.support) for (const t of targetsAt(s).slice(0, 30)) for (const a of legalAngles(t)) {
      const ainv = inverseGeoAtom(a);
      const word = [a, ...tool.word, ainv]; const support = tool.support.map((x) => apply(ainv, x));
      const key = keyOf(word, support); const previous = byKey.get(key);
      if (previous === undefined) { byKey.set(key, pool.length); pool.push({ word, support, key }); continue; }
      const X = [...word, ...geoInverseWord(pool[previous]!.word)];
      const twist = actionOf(X, support);
      if (!twist.size) continue;
      const direct = kindOf(orbit, twist);
      if (direct && needed.includes(direct) && !found.has(direct)) found.set(direct, X);
      isolate(orbit, X, new Set(twist.keys()), twist.keys(), needed, found);
      if (needed.every((k) => found.has(k))) return found;
    }
  }
  return found;
};

const repair = process.argv.includes('--repair');
const shardArg = process.argv.find((a) => a.startsWith('--shard='))?.slice(8);
const [shard, shards] = shardArg ? shardArg.split('/').map(Number) as [number, number] : [0, 1];
const outFile = shards > 1 ? `research/inner-square-expanded/out/L5/tools-L5.shard-${shard}.json` : 'research/inner-square-expanded/out/L5/tools-L5.json';
const previous = repair ? JSON.parse(readFileSync('research/inner-square-expanded/out/L5/tools-L5.json', 'utf8')) as { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> } : undefined;
/**
 * Flip twist from a holonomy loop: L = (tree path x->s) g (tree path x->g(s))^-1
 * fixes x with local rotation phi. C = L T L^-1 and the chain-transported D with
 * the same permutation differ by a position-fixing twist Q = C D^-1 on <= 3 sites;
 * a reflection phi leaves a reflection in Q, isolated by a single-overlap commutator.
 */
const chain = new GeoChain(g, orbits, inc);
const treePath = (s: number): number[] => { const out: number[] = []; while (chain.pa[s] !== s) { out.push(chain.aa[s]!); s = chain.pa[s]!; } return out.reverse(); };
const findViaLoops = (orbit: number, cycle: number[], needed: string[], found: Map<string, number[]>): void => {
  const T = rebasedCycle(g, chain, orbit, cycle); const [x] = chain.ensureOrbit(orbit);
  const sites = orbits.orbits[orbit]!; const step = Math.max(1, Math.floor(sites.length / 4096));
  for (let i = 0; i < sites.length && !needed.every((k) => found.has(k)); i += step) {
    const s = sites[i]!; const us = treePath(s);
    // Reflection holonomy can come only from slices or coarse blocks, so every target is tried.
    for (const t of targetsAt(s)) for (const a of legalAngles(t)) {
      const d = apply(a, s); const L = [...us, a, ...geoInverseWord(treePath(d))];
      const Linv = geoInverseWord(L);
      const at = actionOf(L, [x]).get(x); if (!at || at[0] !== x) continue;
      const [, y, z] = chain.base.get(orbit)!; const ly = trace(Linv, y), lz = trace(Linv, z);
      const C = [...L, ...T, ...Linv]; const W = chain.transport(orbit, x, ly, lz); const D = [...geoInverseWord(W), ...T, ...W];
      const Q = [...C, ...geoInverseWord(D)]; const twist = actionOf(Q, [x, ly, lz]);
      if (!twist.size || [...twist].some(([u, [v]]) => u !== v)) continue;
      const direct = kindOf(orbit, twist);
      if (direct && needed.includes(direct) && !found.has(direct)) found.set(direct, Q);
      isolate(orbit, Q, new Set(twist.keys()), twist.keys(), needed, found);
      if (needed.every((k) => found.has(k))) return;
    }
  }
};

/**
 * Reflection twists through a base-fixing loop: K = L W^-1, where L is a
 * holonomy loop at x and W the chain word with W(x, y, z) = (x, L(y), L(z)),
 * fixes x, y, z in position. Then Q = T K^-1 T^-1 K twists only x, y, z, and the
 * reflection parities of its twists are (e_x + e_y, e_y + e_z, e_z + e_x) for K's
 * local parities e: a K with e = (1, 0, *) or (1, 1, 0) leaves a reflection.
 */
const findViaBaseLoops = (orbit: number, cycle: number[], needed: string[], found: Map<string, number[]>): void => {
  const T = rebasedCycle(g, chain, orbit, cycle); const [x, y, z] = chain.ensureOrbit(orbit);
  const sites = orbits.orbits[orbit]!; const step = Math.max(1, Math.floor(sites.length / 1024));
  for (let i = 0; i < sites.length && !needed.every((k) => found.has(k)); i += step) {
    const s = sites[i]!; const us = treePath(s);
    for (const t of targetsAt(s)) for (const a of legalAngles(t)) {
      const L = [...us, a, ...geoInverseWord(treePath(apply(a, s)))];
      const at = actionOf(L, [x]).get(x); if (!at || at[0] !== x) continue;
      const W = chain.transport(orbit, x, trace(L, y), trace(L, z)); const K = [...L, ...geoInverseWord(W)];
      const Q = [...T, ...geoInverseWord(K), ...geoInverseWord(T), ...K];
      const twist = actionOf(Q, [x, y, z]);
      if (!twist.size || [...twist].some(([u, [v]]) => u !== v)) continue;
      const direct = kindOf(orbit, twist);
      if (direct && needed.includes(direct) && !found.has(direct)) found.set(direct, Q);
      isolate(orbit, Q, new Set(twist.keys()), twist.keys(), needed, found);
      if (needed.every((k) => found.has(k))) return;
    }
  }
};

const tools: Array<{ orbit: number; word: string[] }> = previous?.tools ?? [];
const pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> = previous?.pairTwisters ?? [];
const failures: unknown[] = [];
const hasCycle = new Set(tools.map((t) => t.orbit));
const hasKind = new Set(pairTwisters.map((t) => `${t.orbit}:${t.kind}`));
const resolve = (ids: string[]) => ids.map((id) => { const cut = id.lastIndexOf(':'); const t = g.ids.findIndex((x, i) => `${g.kind[i] === KIND_FRAME ? 'f' : 'e'}:${x}` === id.slice(0, cut)); return 3 * t + [90, -90, 180].indexOf(Number(id.slice(cut + 1))); });
for (let o = 0; o < orbits.orbits.length; o++) {
  if (o % shards !== shard) continue;
  const h = orbits.freedom[o]!.length;
  const needed = h === 1 ? [] : h === 3 ? ['C3'] : h === 4 ? ['C4'] : ['C4', 'flip'];
  if (repair && hasCycle.has(o) && needed.every((k) => hasKind.has(`${o}:${k}`))) continue;
  const started = ms();
  let cycle = repair && hasCycle.has(o) ? resolve(tools.find((t) => t.orbit === o)!.word) : findCycle(o);
  if (!cycle) cycle = findCycleThorough(o);
  if (!cycle) { failures.push({ orbit: o, size: orbits.orbits[o]!.length, missing: 'cycle' }); console.log(`orbit ${o}: no cycle`); continue; }
  if (!hasCycle.has(o)) {
    const action = actionOf(cycle, new Set(cycle.flatMap((a) => [...supportOfAtom(a)])));
    if (!normalClosureConnected(o, [...action.keys()])) { failures.push({ orbit: o, missing: 'normal closure' }); console.log(`orbit ${o}: closure`); continue; }
    tools.push({ orbit: o, word: cycle.map((a) => geoAtomId(g, a)) }); hasCycle.add(o);
  }
  const missing = needed.filter((k) => !hasKind.has(`${o}:${k}`));
  if (missing.length) {
    const found = new Map<string, number[]>();
    // In-place commutators first; holonomy loops when a reflection is needed or nothing turned up.
    for (const [k, w] of findTwisters(o, cycle, missing, repair, false)) found.set(k, w);
    if (!missing.every((k) => found.has(k))) findViaBaseLoops(o, cycle, missing, found);
    if (!missing.every((k) => found.has(k))) findViaLoops(o, cycle, missing, found);
    if (!missing.every((k) => found.has(k))) for (const [k, w] of findTwisters(o, cycle, missing.filter((x) => !found.has(x)), true, true)) found.set(k, w);
    for (const kind of missing) {
      const word = found.get(kind);
      if (word) { pairTwisters.push({ orbit: o, kind, word: word.map((a) => geoAtomId(g, a)) }); hasKind.add(`${o}:${kind}`); }
      else { failures.push({ orbit: o, size: orbits.orbits[o]!.length, missing: kind }); console.log(`orbit ${o}: missing ${kind}`); }
    }
  }
  const took = ms() - started;
  if (process.argv.includes("--verbose") || repair || o % 250 === 0 || took > 5000 || orbits.orbits[o]!.length > 20000) console.log(JSON.stringify({ o, size: orbits.orbits[o]!.length, h, cycleLength: cycle.length, took, failures: failures.length, ms: ms() }));
}
tools.sort((a, b) => a.orbit - b.orbit); pairTwisters.sort((a, b) => a.orbit - b.orbit || a.kind.localeCompare(b.kind));
writeFileSync(outFile, JSON.stringify({ tools, pairTwisters }) + '\n');
writeFileSync(outFile.replace('tools-L5', 'find-tools-report'), JSON.stringify({ orbits: orbits.orbits.length, tools: tools.length, pairTwisters: pairTwisters.length, failures }, null, 1) + '\n');
console.log(JSON.stringify({ done: true, tools: tools.length, pairTwisters: pairTwisters.length, failures: failures.length, examples: failures.slice(0, 10), ms: ms() }));
