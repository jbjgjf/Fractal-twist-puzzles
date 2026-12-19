import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { WorkerLike } from '../src/performance/runner';

const entry = fileURLToPath(new URL('./performance-worker.ts', import.meta.url));

/**
 * A `WorkerLike` backed by a fresh Node process, so every solver starts with
 * empty caches exactly as with a new browser worker. `heapMb` caps the V8
 * heap (typed arrays are outside it); a process that dies reports its last
 * stderr lines, so "JavaScript heap out of memory" is classified as a
 * memory-limit stop.
 */
export const createProcessWorker = (heapMb: number): WorkerLike => {
  const child = fork(entry, [], {
    execArgv: ['--import', 'tsx', `--max-old-space-size=${heapMb}`],
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let terminated = false;
  let stderr = '';
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => { if (!terminated) child.send(message); },
    terminate: () => { if (!terminated) { terminated = true; child.kill('SIGKILL'); } },
  };
  child.stderr!.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4000); });
  child.on('message', (data) => { if (!terminated) worker.onmessage?.({ data: data as Parameters<NonNullable<WorkerLike['onmessage']>>[0]['data'] }); });
  // 'close' fires after stderr is drained, so an out-of-memory message is not lost.
  child.on('close', (code, signal) => {
    if (terminated) return;
    terminated = true;
    const tail = stderr.trim().split('\n').filter(Boolean).slice(-3).join(' ');
    worker.onerror?.({ message: `Solver process exited (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ''}` });
  });
  return worker;
};
