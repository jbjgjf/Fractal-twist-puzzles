import type { MengerPuzzleState } from '@menger/engine';
import { generateRotationFrames, getInnerSquareRadialCatalog, loadMoveSystemData, validateFrameRotation, validateTurnTargetRotation } from '@menger/engine';
import type { SolverAlgorithm, SolverMove, SolverRunResult } from '../algorithm/types';
import type { PuzzleModel } from '../model/puzzleModel';
import { angleOfAtom, createGeoPuzzleModel, isGeoPuzzleState, type GeoMoveCodec, type GeoPuzzleState } from '../model/geoPuzzleModel';
import { buildGeoGroup, geoOrbits, geoSites, KIND_BLOCK, KIND_FRAME, KIND_RING, KIND_SLAB, siteOfPosition, type GeoGroup, type GeoOrbits, type RingCatalog } from './mengerGeoGroup';
import { geoIncidence, type GeoIncidence } from './mengerGeoTransport';
import { GeoSignature } from './mengerGeoSignature';
import { GeoChain, reduceGeoState, type GeoToolData } from './mengerGeoReduction';
import { localLegalityCubies, rotationOfCubie } from './mengerSparseGroup';
import { emitSolverDebug } from '../debug';

export interface Level5Context {
  g: GeoGroup; orbits: GeoOrbits; inc: GeoIncidence; sig: GeoSignature; tools: GeoToolData; chain: GeoChain; codec: GeoMoveCodec;
  model: PuzzleModel<GeoPuzzleState, SolverMove>; buildMs: number;
}
interface ToolFile { tools: Array<{ orbit: number; word: string[] }>; pairTwisters: Array<{ orbit: number; kind: string; word: string[] }> }

let pending: Promise<Level5Context> | undefined;
/**
 * Builds the Level 5 group, orbits, signature basis and certified tools once
 * per process (about half a minute in Node). The catalog and tool data are
 * loaded on demand so they never enter bundles that do not use Level 5.
 */
export const getLevel5Context = (progress?: (message: string) => void): Promise<Level5Context> => {
  pending ??= (async () => {
    const start = performance.now();
    const log = (m: string) => progress?.(`${m} (${Math.round(performance.now() - start)} ms)`);
    await loadMoveSystemData('inner-square', 5);
    const catalog = getInnerSquareRadialCatalog(5);
    if (!catalog) throw new Error('Level 5 inner-square catalog failed to load');
    const g = buildGeoGroup(5, 'inner-square', catalog as RingCatalog, log);
    const orbits = geoOrbits(g); log(`${orbits.orbits.length} orbits`);
    const inc = geoIncidence(g); log('incidence');
    const sig = new GeoSignature(g, orbits); sig.build(log);
    const file = (await import('./innerSquareToolsL5.json')).default as unknown as ToolFile;
    const targetIndex = new Map(g.ids.map((id, t) => [`${g.kind[t] === KIND_FRAME ? 'f' : 'e'}:${id}`, t]));
    const atomOfId = (id: string): number => {
      const cut = id.lastIndexOf(':'); const t = targetIndex.get(id.slice(0, cut));
      const k = [90, -90, 180].indexOf(Number(id.slice(cut + 1)));
      if (t === undefined || k < 0 || !((g.mask[t]! >> k) & 1)) throw new Error(`Unknown certified atom ${id}`);
      return 3 * t + k;
    };
    const tools: GeoToolData = { cycles: new Map(), twisters: new Map() };
    for (const r of file.tools) tools.cycles.set(r.orbit, r.word.map(atomOfId));
    for (const r of file.pairTwisters) {
      const byKind = tools.twisters.get(r.orbit) ?? new Map<string, number[]>(); byKind.set(r.kind, r.word.map(atomOfId)); tools.twisters.set(r.orbit, byKind);
    }
    const frames = generateRotationFrames(5);
    const moves = new Map<number, SolverMove>();
    const codec: GeoMoveCodec = {
      atomOf: (move) => {
        const t = targetIndex.get(move.targetKind === 'frame' ? `f:${move.frameId}` : `e:${move.extensionTargetId ?? move.targetId}`);
        const k = [90, -90, 180].indexOf(move.angle);
        if (t === undefined || !((g.mask[t]! >> k) & 1)) throw new Error(`Illegal Level 5 move ${move.notation}`);
        return 3 * t + k;
      },
      moveOf: (a) => {
        let move = moves.get(a); if (move) return move;
        const t = (a / 3) | 0; const angle = angleOfAtom(a); const suffix = angle === 180 ? '2' : angle === -90 ? "'" : '';
        const id = g.ids[t]!;
        if (g.kind[t] === KIND_FRAME) move = { targetKind: 'frame', targetId: `frame:${id}`, frameId: id, angle, notation: `${frames[t]!.name}${suffix}`, reason: '' };
        else {
          const slot = id.match(/:s(\d{3})/)?.[1]; const depth = id.match(/:d(\d+)/)?.[1];
          const name = g.kind[t] === KIND_BLOCK ? `E${depth}:${slot}` : g.kind[t] === KIND_SLAB ? `S${depth}.${Number(id.slice(-1)) + 1}:${slot}` : id;
          move = { targetKind: 'extension', targetId: id, extensionTargetId: id, angle, notation: `${name}${suffix}`, reason: '' };
        }
        moves.set(a, move); return move;
      },
    };
    log('certified tool data resolved');
    return { g, orbits, inc, sig, tools, chain: new GeoChain(g, orbits, inc), codec, model: createGeoPuzzleModel(g, codec), buildMs: performance.now() - start };
  })();
  return pending;
};

/** Engine state -> piece sites and rotations, by exact lattice lookup. */
const sparseInput = (ctx: Level5Context, state: MengerPuzzleState | GeoPuzzleState): { siteOf: Int32Array; rotation: Uint8Array } => {
  if (isGeoPuzzleState(state)) return { siteOf: state.siteOf, rotation: state.rotation };
  const { g } = ctx; const siteOf = new Int32Array(g.N).fill(-1), rotation = new Uint8Array(g.N); const taken = new Uint8Array(g.N);
  for (const c of state.cubies) {
    const home = siteOfPosition(g, ...c.homePosition), site = siteOfPosition(g, ...c.currentPosition);
    if (home < 0 || site < 0 || siteOf[home] !== -1 || taken[site]) throw new Error('Cells do not bijectively occupy the canonical sites');
    if (ctx.orbits.orbitOf[home] !== ctx.orbits.orbitOf[site]) throw new Error(`Cell ${c.id} leaves its reachable orbit`);
    siteOf[home] = site; taken[site] = 1; rotation[home] = rotationOfCubie(c);
  }
  return { siteOf, rotation };
};

/**
 * Engine legality for the targets a word uses. The occupied lattice never
 * changes, so each target is primed once from exactly the cells that can
 * collide with it (its cylinder neighbourhood; for a frame, its own layers);
 * the model's own `isMoveLegal` then re-judges every distinct atom.
 */
const primedTargets = new WeakMap<object, Set<number>>();
const checkWithEngineModel = (ctx: Level5Context, model: PuzzleModel<MengerPuzzleState, SolverMove>, state: MengerPuzzleState, atoms: Iterable<number>): void => {
  const { g } = ctx;
  let primed = primedTargets.get(state.turnTargets); if (!primed) { primed = new Set(); primedTargets.set(state.turnTargets, primed); }
  const distinct = [...new Set(atoms)].filter((a) => !primed.has(a));
  if (!distinct.length) return;
  const byPosition = new Int32Array(g.S ** 3).fill(-1);
  state.cubies.forEach((c, i) => { const [x, y, z] = c.currentPosition; byPosition[((x + g.E) * g.S + y + g.E) * g.S + z + g.E] = i; });
  const cubieAt = (p: [number, number, number]) => { const i = byPosition[((p[0] + g.E) * g.S + p[1] + g.E) * g.S + p[2] + g.E]!; return i < 0 ? undefined : state.cubies[i]; };
  for (const a of distinct) {
    const move = ctx.codec.moveOf(a); const t = (a / 3) | 0;
    if (move.targetKind === 'extension') {
      const target = state.turnTargetById.get(move.extensionTargetId!);
      if (!target) throw new Error(`Engine has no target ${move.extensionTargetId}`);
      if (!validateTurnTargetRotation(localLegalityCubies(target, cubieAt, g.E), target, move.angle).legal) throw new Error(`Engine rejects ${move.notation}`);
    } else {
      const frame = state.frameById.get(move.frameId!);
      if (!frame) throw new Error(`Engine has no frame ${move.frameId}`);
      const layer = Array.from(geoSites(g, t), (s) => cubieAt([g.x[s]!, g.y[s]!, g.z[s]!])!);
      if (!validateFrameRotation(layer, frame, move.angle).legal) throw new Error(`Engine rejects ${move.notation}`);
    }
    if (!model.isMoveLegal(state, move)) throw new Error(`Model rejected ${move.notation}`);
    primed.add(a);
  }
};

/** Above this many atoms the solution stays a typed array (moves are not materialised as objects). */
const maxMaterializedMoves = 2_000_000;
const poolSize = 4096;
let poolCache: SolverMove[] | undefined;

export const level5InnerSquareCertifiedAlgorithm: SolverAlgorithm<MengerPuzzleState | GeoPuzzleState, SolverMove> = {
  id: 'level5-inner-square-certified',
  name: 'Level 5 complete inner-square reduction',
  version: '0.1.0',
  levelsSupported: [5],
  moveSystemsSupported: ['inner-square'],
  // Constructive proof and certificate: docs/proofs/inner-square-level5.md.
  completeIn: ['inner-square'],
  // Its only searches are the stabilizer-chain trees, which record their effort.
  searchMetricsIn: ['inner-square'],
  /** Catalog, group, orbits, incidence, signature basis and tools; chain trees stay lazy per orbit. */
  async prepare() { await prepareLevel5(); },
  async solve(model, state): Promise<SolverRunResult> {
    const start = performance.now();
    const cubieCount = isGeoPuzzleState(state) ? state.siteOf.length : state.cubies.length;
    const input_state = { level: state.level, cubieCount, stateKey: model.stateFingerprint(state), progress: { solvedCubies: 0, positionSolved: 0, cornerOrientationSolved: 0, edgeFrameSolved: 0, extensionSolved: 0, totalCubies: cubieCount, totalCorners: 8, totalEdges: 0 } };
    const base = { name: this.name, version: this.version, level_supported: [5], input_state, complexity_estimate: 'Linear-size stabilizer-chain trees per orbit; pure commutator tools; sparse integer replay.' };
    const failure = (notes: string): SolverRunResult => ({ ...base, output_moves: [], move_count: 0, runtime_ms: performance.now() - start, success: false, explanation: [], final_strategy: 'Level 5 certified reduction rejected the input.', notes });
    if (state.level !== 5 || state.moveSystem !== 'inner-square') return failure('Requires Level 5 with the inner-square move system.');
    try {
      const log = (m: string) => emitSolverDebug(this.id, m);
      const ctx = await getLevel5Context(log);
      const input = sparseInput(ctx, state);
      const solvedPieces = input.siteOf.reduce((n, s, p) => n + (s === p && input.rotation[p] === 0 ? 1 : 0), 0);
      input_state.progress.solvedCubies = solvedPieces; input_state.progress.positionSolved = input.siteOf.reduce((n, s, p) => n + (s === p ? 1 : 0), 0);
      const result = reduceGeoState(ctx.g, ctx.orbits, ctx.sig, ctx.chain, ctx.tools, input, log);
      if (!isGeoPuzzleState(state)) checkWithEngineModel(ctx, model as PuzzleModel<MengerPuzzleState, SolverMove>, state, result.atoms);
      const materialize = result.atoms.length <= maxMaterializedMoves;
      return {
        ...base, success: true, move_count: result.atoms.length, runtime_ms: performance.now() - start,
        output_moves: materialize ? Array.from(result.atoms, (a) => ctx.codec.moveOf(a)) : [],
        explanation: [{ phase: 'level 5 certified reduction', objective: 'Cancel the joint Z4 signature; place each orbit with pure 3-cycles carried by its stabilizer-chain trees; clear orientations with two-site twists and the D4 commutator; replay every atom independently.',
          observation: JSON.stringify({ placements: result.placements, twists: result.twists, normalizationAtoms: result.normalization, replaySelectedEntries: result.selectedEntries, chainSites: ctx.chain.visited, contextBuildMs: Math.round(ctx.buildMs) }),
          progress: { ...input_state.progress, solvedCubies: cubieCount, positionSolved: cubieCount } }],
        final_strategy: 'Joint signature normalization, stabilizer-chain transport of commutator 3-cycles, transported two-site twists, final D4 commutator.',
        notes: `Exactly solved with the full Level 5 square-subset move system; independently replayed over ${result.selectedEntries} selected-cell updates. Not optimal.`
          + (materialize ? '' : ` The ${result.atoms.length}-atom solution is kept as a typed array; output_moves is not materialised above ${maxMaterializedMoves} moves.`),
      };
    } catch (error) { return failure(error instanceof Error ? error.message : String(error)); }
  },
  /**
   * Every frame atom plus a fixed uniform sample of equal size from the block
   * and slab atoms and from the inner-ring atoms (seeded, so CLI and Lab
   * scramble identically). Sampling the 2,000,169 atoms keeps each scramble
   * step from judging two million candidates.
   */
  scrambleMovePool(model, state) {
    const ctx = poolContext; if (!ctx) throw new Error('Call getLevel5Context before scrambling Level 5');
    if (!poolCache) {
      const { g } = ctx; const frames: number[] = [], extensions: number[] = [], rings: number[] = [];
      for (let t = 0; t < g.T; t++) for (let k = 0; k < 3; k++) if ((g.mask[t]! >> k) & 1) (g.kind[t] === KIND_FRAME ? frames : g.kind[t] === KIND_RING ? rings : extensions).push(3 * t + k);
      let seed = 0x5eed5;
      const pick = (from: number[]) => { const out: number[] = []; const taken = new Set<number>(); while (out.length < Math.min(poolSize, from.length)) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; const i = seed % from.length; if (!taken.has(i)) { taken.add(i); out.push(from[i]!); } } return out; };
      const size = Math.min(poolSize, frames.length);
      poolCache = [...pick(frames).slice(0, size), ...pick(extensions).slice(0, size), ...pick(rings).slice(0, size)].map((a) => ctx.codec.moveOf(a));
    }
    if (!isGeoPuzzleState(state)) checkWithEngineModel(ctx, model as PuzzleModel<MengerPuzzleState, SolverMove>, state as MengerPuzzleState, poolCache.map((m) => ctx.codec.atomOf(m)));
    return poolCache;
  },
};

let poolContext: Level5Context | undefined;
/** Resolves the context and enables `scrambleMovePool` (which must stay synchronous). */
export const prepareLevel5 = async (progress?: (message: string) => void): Promise<Level5Context> => {
  poolContext = await getLevel5Context(progress);
  return poolContext;
};
