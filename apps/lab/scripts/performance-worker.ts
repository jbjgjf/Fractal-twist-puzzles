/**
 * Node counterpart of the Lab's solver worker for the overall performance
 * comparison: one child process per worker, speaking the same messages
 * (`perf-ready` once loaded, then one request). The parent kills it when done.
 */
import { onSolverDebug } from '@menger/solver-core';
import { evaluateSolver, generateProblems, memoryApiName } from '../src/performance/workerEvaluation';
import type { PerformanceMessage, PerformanceRequest } from '../src/performance/protocol';

console.debug = () => {};
const send = (message: PerformanceMessage | { kind: 'debug'; event: unknown }): void => { process.send!(message); };
onSolverDebug((event) => send({ kind: 'debug', event }));

process.on('message', async (request: PerformanceRequest) => {
  try {
    if (request.kind === 'perf-inputs') {
      const { problems, scrambleMs } = await generateProblems(request.spec);
      send({ kind: 'perf-inputs-result', problems, scrambleMs, memoryApi: memoryApiName() });
    } else {
      await evaluateSolver(request, send);
    }
  } catch (cause) {
    send({ kind: 'perf-error', message: cause instanceof Error ? cause.message : String(cause) });
  }
});
send({ kind: 'perf-ready' });
