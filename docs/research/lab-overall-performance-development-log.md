# Overall performance comparison: development log

How the Lab's overall solver-performance comparison was designed and built: the decisions, what was tried, what went wrong, and how each problem was resolved. The resulting method is described in [`lab-overall-performance.md`](lab-overall-performance.md).

## 0. Starting point

Before this work, **Moves vs. compute** ran every solver in **one** browser worker:
- each solver got one untimed warm-up solve;
- the solver order rotated per seed;
- the chart showed median wall time against median moves.

Against the new requirements this had six gaps:

1. **Shared caches.** All solvers lived in one JavaScript realm, so one solver's warm-up could build tables another solver uses. A sanity run showed it: `level2-slice-reduction` warms the Level 2 certified library for its fallback. Run after it in the same process, `level2-certified` "prepared" in 0 ms.
2. **No preparation or cold numbers.** The warm-up was discarded, so the first-use cost of a solver was invisible.
3. **No failure categories.** A failed solve was a boolean. There was no timeout, memory or crash status, and the average left failures out.
4. **No time limit.** A solve that never returned blocked the comparison until the tab was closed.
5. **No search effort and no memory.**
6. **Mixed goals.** The two Level 2 rotation solvers accept any of 24 orientations. They were plotted with exact solvers without being ranked separately.

## 1. Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Isolation | one **fresh worker per solver**, solvers run one at a time | the only way to rule out cache sharing in a browser; sequential runs avoid CPU contention |
| Scrambling | a separate worker scrambles every seed, then is terminated; solvers receive only encoded states plus a fingerprint | no scramble history or scrambler caches reach a solver; the fingerprint proves every solver got the same state |
| First-use cost | explicit `prepare()` hook on every complete solver; a proxy warm-up solve only as a labelled fallback | preparation must be measured, not inferred from a warm-up that also solves something |
| Cold vs prepared | cold solve on an **extra unranked seed**, then prepared solves of every ranked seed | the first ranked solve must not be a re-solve of the warm-up problem (§3.2) |
| First total | measured as **one interval** (prepare start → end of cold solve) | summing separately rounded phases would hide gaps; harness work is kept outside the interval |
| Harness work | worker start, catalog load, model, input decoding: measured, reported, **not charged** | identical for all solvers; mixing it in would blur the solver differences |
| Level 5 compact model | charged to the Level 5 solver's preparation, and the report says so | the model shares that solver's group and cannot be separated from it |
| Search effort | counters in shared primitives; a solver reports them only in move systems where **all** its search paths are counted (`searchMetricsIn`) | a partial count would look like a small number; "not reported" is honest |
| Search in the cost | **never** added | its work is already inside the measured solve time; adding it would count it twice |
| Memory | best available API; never estimated; the memory limit is checked after each phase and never claimed as enforced in the browser | no browser can cap a worker's memory, and an estimate must not look like a measurement |
| Cost | `prep / N + prepared solve + moves × w`, w in s/move, N a positive integer | one unit (seconds); w and N state the trade-off explicitly; the cold total stays a separate figure |
| Ranking | success rate first, then mean cost over problems **all** solvers of that rate solved; exact ties share a rank; no common problem means incomparable | no arbitrary penalty constant; a failure can never make a solver cheaper; both edge cases are explicit |
| Goals | ranked in separate groups, using the solver's declared goal | different problems must not share one ranking |
| Re-ranking | the report keeps raw measurements; w and N only re-rank them | changing a setting must not re-measure |

The alternative to the ranking rule was a single score with a penalty per failure (for example "a failure costs the time limit"). It was rejected because the penalty constant would decide the ranking and has no physical meaning.

## 2. Building blocks

1. **Search counters** (`packages/solver-core/src/searchMetrics.ts`): one counter set per JavaScript realm, read as a delta around each phase.
   - Instrumented: every shared search primitive, namely geo site trees, pair, sparse-pair and anchor transport, factored fiber tables, the Level 2 certified BFS and conjugator searches, block-restoration beam search, the rotation solvers' searches, and the Level 1 fallback frame search.
   - Not instrumented: the cubing.js search used by the Level 1 solver, which is third-party code.
   - Coverage is declared per solver and system with `searchMetricsIn`.
2. **Preparation hooks.** `prepare(model, level, system)` on every complete solver. It builds exactly what a first solve would build lazily (table in the main document).
3. **Worker protocol** (`apps/lab/src/performance/protocol.ts`).
   - The worker announces every phase (`perf-phase-start`). The main thread can then time the limit without trusting the worker.
   - Every value is a `Measurement`: measured, estimated or unavailable.
4. **Worker side** (`workerEvaluation.ts`): setup, prepare, cold and prepared trials, with fingerprint checks.
5. **Runner** (`runner.ts`): main-thread orchestration.
   - It runs the scrambler worker, then one fresh worker per solver.
   - A per-phase timer terminates a worker that runs over. The solver then restarts and re-prepares from the next seed.
   - It classifies crashes and supports cancellation.
6. **Ranking** (`ranking.ts`): pure functions over a stored report.
7. **UI** (`ComparePage.tsx`, `components/OverallRanking.tsx`).
   - Settings for w, N, the time limit, the memory limit and the solver order, with the explanations.
   - The progress line and the Stop button.
   - The chart, now fed only from prepared solves.
   - The ranking table, plus per-solver phase and trial details.
   - JSON download, and the last report kept in `localStorage`.
8. **CLI** (`apps/lab/scripts/performance.ts`): the same runner with one Node process per solver (`processWorker.ts`), which also makes memory measurable.

## 3. Problems found and how they were resolved

### 3.1 Level 2 certified preparation missed lazily built tables

The first real-browser run showed `level2-certified` with preparation 125 ms and cold solve 676 ms, but prepared solves of 6–37 ms. `prepare()` built the atom library, but each orbit's conjugator tables (3-cycles and orientation pairs) were still built on first use inside `solve`.

**Fix:** `warmLevel2CertifiedSolver` now also builds every table the solve could need, under the same condition the solve uses. Three solvers share this function: slice reduction, block restoration and the rotation solvers. A test asserts that prepared `level2-certified` solves now run 0 searches.

### 3.1b Level 1 preparation missed cubing's search initialisation

The first CLI run at Level 1 showed preparation 16 ms, cold first total 120 ms and prepared solves of 1.1 ms. `prepare()` built the calibration, but cubing.js loads its 3x3x3 search code and tables on the first `experimentalSolve3x3x3IgnoringCenters` call, so about 100 ms of one-time work landed in the cold solve.

**Fix:** `prepareLevel1Calibration` also runs cubing's search once on a fixed two-move pattern. This is not a solve of any input. It is the initialisation the first real solve would otherwise do. After the fix: preparation 116 ms, cold first total 123 ms, prepared solve 1.15 ms. The Level 2 solvers that use the block quotient prepare through the same function.

### 3.2 The cold solve made the first ranked problem a re-solve

The first design solved seed 1 cold, then solved seeds 1..k prepared. So the first prepared solve repeated the cold problem, with any state-specific caches already warm.

**Fix:** the cold solve now uses an extra seed `k+1` that is never ranked. The scrambler generates it with the others; the report marks it `ranked: false`.

### 3.3 Harness work inside the cold interval

Decoding the cold input and checking its fingerprint happened inside the cold interval.

**Fix:** the cold input is decoded during setup. Its fingerprint is checked again, on a fresh copy, after the timer stops. Prepared inputs are decoded and checked before each timer starts.

### 3.4 Cancelling while a worker was loading did not stop the solver

Review of the runner found a gap. If Stop was pressed between `new Worker()` and the worker's `perf-ready`, no active worker was registered. That solver then ran all of its trials.

**Fix:** `startWorker` registers the loading worker as active. The evaluation loop also checks the cancellation flag after every start. A test cancels during a slow load and asserts that the worker was terminated before it received any work.

### 3.5 A solver failing before it reports its goal landed in the wrong group

The goal arrived with `perf-setup`, so a rotation solver whose worker failed to load would have been ranked with the exact solvers.

**Fix:** the runner takes the declared goal from the solver registry up front (`declaredGoal`). The worker's report only confirms it. Covered by a test.

### 3.6 Endless restarts after a preparation timeout

Restarting after a timeout makes sense for one slow problem. A preparation that exceeds the limit would exceed it again in every new worker.

**Fix:** a stop in the start, setup or prepare phase records every remaining trial as `not-run` and does not restart. Covered by a test.

### 3.7 Memory in the browser

The headless Chrome check showed that a dedicated worker has neither `measureUserAgentSpecificMemory` (it needs cross-origin isolation) nor `performance.memory`. The report states the API as `none`.

The Lab is not served cross-origin isolated. Changing its headers would affect every page and every external resource, so memory stays *not available* in the browser.

The CLI was added partly to measure memory. In Node, sampling `rss` after each phase was replaced by `process.resourceUsage().maxRSS`, which is the true peak so far. Its unit was checked on macOS: a 400 MB allocation showed `rss / maxRSS = 1024.2`, so `maxRSS` is in KiB, as libuv normalises it.

### 3.8 Node test harness

1. **The tsx loader in worker threads.** The first integration test ran the worker code in `worker_threads` with `execArgv: ['--import', 'tsx']`. Every extensionless TypeScript import failed with `ERR_MODULE_NOT_FOUND`, because the thread did not get the loader. Switched to child processes (`fork`), which do.
2. **Lost IPC messages.** The child sent its last messages and disconnected at once. `process.send` is asynchronous, so the last phases were lost: the test saw only `setup` and `prepare`. The fixture then waited for every send callback.
3. **One worker entry.** The fixture was replaced by the CLI's persistent worker entry (`scripts/performance-worker.ts`). It never exits by itself; the parent terminates it, as the browser page does. The race in item 2 is gone with it.
4. **Out-of-memory messages.** The process adapter reports a crash on `close`, not `exit`, so V8's "JavaScript heap out of memory" text on stderr is read before classification.

### 3.9 A test that tested the wrong thing

The crash-classification test first injected the crash *after* the cold trial had already been reported. So the trial was solved and the expected `memory-limit` never appeared. The fault was the test's injection index, not the runner; fixed by crashing right after the cold phase starts.

### 3.10 The old Level 5 browser driver

`research/inner-square-expanded/level5/browser-check.mjs` waited for "1/1 runs" in the page status. The new page reports "N/N solvers" and "· running" until done, so the driver's completion test was updated to that. The new general driver is `apps/lab/scripts/compare-browser-check.mjs`. It also checks that the main thread stays responsive.

### 3.11 Reports were megabytes

The first Level 3 and Level 4 reports were 1 MB and 11 MB. Almost all of it was the `inputs` list: the engine model's fingerprint serialises the whole state (160,000 cells at Level 4), and the report stored it for every input. A report that size also cannot be kept in `localStorage`.

**Fix:** reports now keep `fingerprintHash`, a cyrb53 hash plus the fingerprint's length (`apps/lab/src/performance/hash.ts`). Workers still compare full fingerprints. The saved reports were converted with the same function, without re-measuring, which brought the whole result folder from 25 MB to 204 KB. A runner test checks the hash format.

### 3.12 A browser-only sentence in Node reports

The memory-limit note said "browsers cannot stop it earlier", but the worker code also runs in the Node CLI. The note now names the API that produced the reading and says the limit was checked after the trial. The memory-limit demo was re-run with the new wording rather than edited.

## 4. Order bias

Solvers run in the listed order by default. The page and the CLI can reverse or shuffle it, and the report records the order used. A reversed-order CLI run at Level 2 was made to see whether order matters (results in the main document).

## 5. Measurements

All runs are in [`research/results/lab-performance/`](../../research/results/lab-performance/). Tables and discussion are in §10 of the main document. Points that bear on the development:

- **The fixes hold.**
  - `level2-certified` prepared solves run 0 searches in every run: CLI and browser, both systems.
  - `level1-quotient`'s cold solve is now about 7 ms against about 1.2 ms prepared. Before the fix it was about 100 ms.
- **The two runtimes agree.** Browser and CLI runs produce identical move counts and identical search counts, so the counters are deterministic and runtime-independent. Times differ by up to about 20%.
  - Level 5 search counts: browser and CLI both show 9,375 searches cold and 2,094 prepared.
- **Order has no visible effect at Level 2.** A reversed-order run at Level 2 standard reproduced the ranking, with prepared medians within 3%.
- **Near ties are real.**
  - The Level 2 inner-square exact group flipped between the CLI and the browser (4.37 against 4.53 s, and 4.41 against 4.34 s).
  - Level 4 standard at the default weight is 269.4 against 269.5 min.
  - Both docs therefore describe the ranking as descriptive, and show the per-seed values.
- **Both limit paths work on real solvers.**
  - A 400 MB memory limit marked `level2-slice-reduction` (706 MB peak RSS) as `memory-limit` on every trial, while its JS heap stayed under the V8 cap.
  - A 3 s time limit terminated its preparation (6 s) and left its problems `not-run` without a restart loop.
- **Level 5 in the browser.** 365 s in total: preparation 20 s, cold solve 214 s, prepared solve 106 s. The main thread answered every 5-second probe within 1 ms.
- **Every solver solved every problem.** No solver failed or timed out at Levels 1–5 with the default limits (60 s to 1800 s per phase).
