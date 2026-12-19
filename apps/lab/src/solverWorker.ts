import {
  getAlgorithm,
  createMengerPuzzleModel,
  onSolverDebug,
  runBenchmark,
  createSeededRng,
  scrambleState,
} from '@menger/solver-core';
import type { MoveSystem } from '@menger/engine';
import type { SolverWorkerRequest, SolverWorkerResponse } from './solverWorkerProtocol';
import type { PerformanceMessage, PerformanceRequest } from './performance/protocol';
import { evaluateSolver, generateProblems, memoryApiName } from './performance/workerEvaluation';
import { restoreCubies } from './performance/inputs';

const send = (message: SolverWorkerResponse): void => self.postMessage(message);
const sendPerformance = (message: PerformanceMessage): void => self.postMessage(message);
const maxTransferredPlaybackMoves = 10_000;

onSolverDebug((event) => send({ kind: 'debug', event }));

const supportedAlgorithm = (algorithmId: string, moveSystem: MoveSystem) => {
  const algorithm = getAlgorithm(algorithmId);
  if (!algorithm) throw new Error(`Unknown solver algorithm: ${algorithmId}`);
  if (!(algorithm.moveSystemsSupported ?? ['standard']).includes(moveSystem)) {
    throw new Error(`${algorithmId} does not support the selected move system.`);
  }
  return algorithm;
};

self.onmessage = (event: MessageEvent<SolverWorkerRequest | PerformanceRequest>): void => {
  void (async () => {
    try {
      const request = event.data;
      if (request.kind === 'perf-inputs') {
        const { problems, scrambleMs } = await generateProblems(request.spec);
        sendPerformance({ kind: 'perf-inputs-result', problems, scrambleMs, memoryApi: memoryApiName() });
        return;
      }
      if (request.kind === 'perf-evaluate') {
        await evaluateSolver(request, sendPerformance);
        return;
      }

      const model = createMengerPuzzleModel(request.moveSystem);
      const algorithm = supportedAlgorithm(request.algorithmId, request.moveSystem);

      if (request.kind === 'scramble') {
        const canonical = model.createState(request.level);
        const pool = algorithm.scrambleMovePool ? (state: typeof canonical) => algorithm.scrambleMovePool!(model, state) : undefined;
        const { state, moves } = scrambleState(model, canonical, createSeededRng(request.seed), request.length, pool);
        send({ kind: 'scramble-result', result: { moveCount: moves.length, cubies: state.cubies.map((c) => ({
          id: c.id, currentPosition: [...c.currentPosition],
          orientation: [c.orientation.x, c.orientation.y, c.orientation.z, c.orientation.w],
        })) } });
        return;
      }

      if (request.kind === 'benchmark') {
        const result = await runBenchmark(model, algorithm, request.spec);
        send({ kind: 'benchmark-result', result });
        return;
      }

      const canonical = model.createState(request.level);
      const result = await algorithm.solve(model, {
        ...canonical,
        cubies: restoreCubies(canonical.cubies, request.cubies),
      });
      // Hundreds of thousands of verbose SolverMove objects are useful to CLI
      // consumers but not to the Lab, which intentionally skips playback above
      // this limit. Avoid cloning tens of megabytes back to the UI thread.
      send({
        kind: 'solve-result',
        result: request.level >= 4 || result.move_count > maxTransferredPlaybackMoves
          ? { ...result, output_moves: [] }
          : result,
      });
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      if (event.data.kind === 'perf-inputs' || event.data.kind === 'perf-evaluate') sendPerformance({ kind: 'perf-error', message: error.message });
      else send({ kind: 'error', message: error.message, stack: error.stack });
    }
  })();
};

// The performance runner times worker start-up until this message.
sendPerformance({ kind: 'perf-ready' });
