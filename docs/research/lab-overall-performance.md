# Overall solver performance in the Algorithm Lab

The Lab's **Moves vs. compute** page (`/lab/compare`) keeps its moves × time chart and adds an **overall ranking**: per-solver success rate, a cost per solved problem in seconds, the measured phases behind that cost, search effort, and memory where it can be measured. The same measurement runs from the command line (`npm run perf:compare`), where memory is measured.

This document fixes what each number means, what each time includes, how the ranking is decided, what is and is not measured, and how to reproduce the results. The development history (attempts, problems and fixes) is in [`lab-overall-performance-development-log.md`](lab-overall-performance-development-log.md).

## 1. What is recorded per solver

| Value | Status | Where it comes from |
| --- | --- | --- |
| Solution moves | measured | `move_count` of each solved trial |
| Success rate | measured | solved ranked problems ÷ all ranked problems; the rest are split into `failed`, `timeout`, `memory-limit`, `crashed`, `not-run` |
| Cold first total | measured | one interval: start of preparation → end of the first solve |
| Preparation | measured | the solver's `prepare()` hook, in a fresh worker |
| Prepared solve time | measured | wall time of each `solve()` call after preparation, in the same worker |
| Search effort | measured **or not reported** | counters in the shared search primitives (§6); "not reported" when the solver has search paths that are not counted |
| Memory | measured **or not available** | the best memory API of the runtime (§7); never estimated |
| Limits used | recorded | time limit per phase, memory limit, and how the memory limit was applied |
| Harness times | measured, not charged | worker start, setup (catalog, model, input decoding), input generation |

Every number in a report is a `Measurement`: `measured`, `estimated` (with its basis) or `unavailable` (with a reason). The comparison never shows an estimate as a measurement, and no value is used in the cost or ranking unless it was measured. Unmeasured search counts are shown as "not reported", never as 0.

A measured search count of 0 is a real result. It means the solve ran no search because every table it needed was built in preparation. `level2-certified` prepared solves are an example.

## 2. Phases and what each time includes

Each solver is measured alone in a **new worker**: a dedicated Web Worker in the browser, a new Node process in the CLI. Its phases:

| Phase | Charged to the solver? | Includes | Excludes |
| --- | --- | --- | --- |
| worker start | no (harness) | `new Worker()` until the module loaded (`perf-ready`) | — |
| setup | no (harness) | move-system catalog (`loadMoveSystemData`), engine model, solved state, decoding the cold-start input | anything solver-specific |
| **preparation** | yes | `prepare(model, level, system)`: the libraries, tables, groups and calibrations the solver would otherwise build on first use (table below) | input decoding |
| **cold solve** | yes | the first `solve()` call, on the unranked cold-start problem, straight after preparation | input decoding and fingerprint check (done before preparation, re-checked after the timer stops) |
| **prepared solve** | yes | one `solve()` call per ranked problem, in the prepared worker: search, solution generation, and any verification the solver does itself (for example the Level 5 solver's independent replay) | decoding and fingerprint check of the input (done before the timer starts); memory sampling |

- **Cold first total** = preparation + cold solve, measured as **one interval** (not summed), from preparation start to the end of the cold solve.
- The cold solve uses an extra seed (`seeds + 1`) that is not ranked. So no ranked problem is a re-solve of the problem that warmed the worker.
- **Cold** means the first solve in a fresh worker with empty caches. **Prepared** (warm) means a later solve in the same worker after `prepare()` and the cold solve. Prepared solves may still benefit from anything the cold solve left in memory (JIT, lazily built tables). That is part of what "prepared" means, and the cold total shows the difference.
- Harness times are identical for all solvers and are reported separately. They are not part of the solver's cost.
- The Level 5 inner-square compact model shares the Level 5 solver's group, so building it cannot be separated from the solver. It is charged to that solver's preparation, and the report says so in the preparation scope.

### What `prepare()` builds

Every solver listed on the comparison page has a `prepare()` hook. A solver without one would be prepared by one solve of the solved cube, labelled in the report as a *proxy*, but no complete solver needs it today.

| Solver | Preparation |
| --- | --- |
| `level1-quotient` | cubing.js calibration of the Level 1 frame, and cubing.js's 3x3x3 search, whose code and tables load on its first call (warmed on a fixed two-move pattern) |
| `level2-certified` | atom library, orbits, tools, parity words and every conjugator table (3-cycles and orientation pairs) |
| `level2-slice-reduction`, `level2-inner-square-coset` | slice-reduction tables, the block-quotient (Level 1) calibration and cubing search, and the certified library for the fallback |
| `level2-rotation-target`, `level2-rotation-quotient-search` | move group, target geometry or the quotient neighbour table, and the certified library |
| `level2-block-restoration` | block geometry and distance bound (inner-square) or restoration library (standard), block-quotient calibration, certified library |
| `level3-slice-reduction` | Level 3 slice-reduction and block-quotient tables |
| `level3/4-block-restoration` | move group, block geometry, distance bound, macro group, and the preparation of its completion solver and macro restoration |
| `level3/4-inner-square-certified` | sparse move groups of both systems and the joint inner-square signature basis (per-orbit transport tables stay lazy, see below) |
| `level4-slice-reduction` | Level 4 slice-reduction tables |
| `level5-inner-square-certified` | Level 5 catalog, typed-array group, orbits, incidence, Ψ signature basis and tools, and with them the compact model (stabilizer-chain trees stay lazy, see below) |

Some per-orbit structures are built on demand inside `solve`, by design: the transport tables of the Level 3–4 inner-square solvers and the stabilizer-chain trees at Level 5. Building them for every orbit up front would cost far more than a solve. A problem that needs one builds it, and the cold solve usually builds the first ones. This is why the cold first total can exceed preparation plus a prepared solve.

## 3. Overall cost

For each **solved** ranked problem, in seconds:

```
cost = preparation / N  +  prepared solve time  +  moves × w
```

- **w**, the weight per move, in **seconds per move**, prices solution length in the unit of compute. One way to read it is "the time to execute one turn". With w = 0 the ranking is by computation alone. The default is 0.001 s/move.
- **N**, amortization, a positive integer: how many problems share one preparation. N = 1 charges the whole preparation to every problem (one cold use). A large N approaches the per-problem cost of a long-running solver service. The default is 1.
- The **cold first total** is reported next to the cost. It is not part of the formula, and the formula is not used to approximate it.
- **Search counts and memory are never added to the cost.** Search work is already inside the measured solve time, so adding it would count it twice.
- The cost per solver is the **mean** over a set of solved problems (§4). Changing w or N re-ranks the stored measurements at once. Nothing is measured again: the page recomputes from the stored report, and the CLI does it with `--rank=<report.json>`.

## 4. Ranking

Rules, applied separately to each **goal**:

1. **Success rate first.** A solver that solves more ranked problems ranks higher. Failures, timeouts, memory-limit stops, crashes and problems that never ran all count against it, out of all ranked problems. A failed preparation leaves the solver with 0 solved.
2. **Same success rate: cost over the common problems.** Solvers with the same success rate are compared by mean cost over the problems that *all of them* solved. A failure therefore cannot make a solver look cheaper by dropping its hardest problem from the average. Each solver's mean over its own solved problems is shown for information only.
3. **Ties.** Exactly equal compared costs share a rank (competition ranking: 1, 2, 2, 4).
4. **Incomparable.** Solvers with the same success rate that share no solved problem cannot be compared on cost. They share a rank and are marked *incomparable*.
5. **Goals are never mixed.** `level2-rotation-target` and `level2-rotation-quotient-search` accept any of the 24 whole-cube orientations of the solved state, an easier goal than the exact solved state. They are ranked in their own group. A solver's goal comes from its declaration (`SolverAlgorithm.goal`), so a solver that fails before reporting is still grouped correctly.

The ranking depends on w and N, and the page says so next to it. Small cost differences are within run-to-run noise: the ranking describes one run on one device and is not a performance claim. The per-seed values are in the report for judging the spread.

## 5. Fair measurement

- **Same problems.** One separate worker scrambles every seed (ranked seeds `1..k` and the cold seed `k+1`) with the reference solver's generator set, then is terminated. Every solver receives the same encoded states and nothing else: no scramble history and no caches from the scrambler. Each solver worker re-derives the state's fingerprint and aborts on a mismatch.
- **Fresh worker per solver.** Workers never share memory, so one solver's warm caches cannot help another. A test checks this: two fresh processes report identical preparation search work.
- **One at a time.** Solvers run sequentially, so they never compete for CPU. The order is *listed*, *reversed* or *shuffled*, and is recorded in the report (`solverOrder`). Re-running in another order shows whether order effects matter (thermal state, garbage left by the previous worker). The page lists results in the listed order.
- **Failures are not hidden.** Failed trials keep their time and notes, and they count in the success rate (§4).

## 6. Search effort

Shared search primitives count their work with `recordSearch(statesExamined, candidateEvaluations)` (`packages/solver-core/src/searchMetrics.ts`). The values are reported per trial as a delta:

- **searches**: the number of search runs, each one BFS, beam search, or pair or anchor tree;
- **states examined**: the states a search reached, measured as dequeued, settled or visited depending on the primitive;
- **candidate evaluations**: the successor moves or candidates tried from those states (generators applied, block agreements scored).

Instrumented primitives: geo site trees, pair and sparse-pair transport tables and anchor trees, factored fiber pair tables, the Level 2 certified orientation BFS and conjugator searches, block-restoration beam search, rotation-solver neighbour and short-solution searches, and the Level 1 fallback frame search.

A solver reports counts only for the move systems where **every** search path it can take is instrumented (`SolverAlgorithm.searchMetricsIn`). Otherwise its counts are "not reported", never a partial number.

| Reported | Solvers |
| --- | --- |
| standard and inner-square | `level2-certified`, `level2-rotation-target`, `level2-rotation-quotient-search` |
| standard | `level4-slice-reduction` |
| inner-square | `level3-inner-square-certified`, `level4-inner-square-certified`, `level5-inner-square-certified` |
| not reported | `level1-quotient` (cubing.js search is not instrumented), `level2-slice-reduction`, `level2-inner-square-coset`, `level3-slice-reduction`, all block-restoration solvers |

Search counts are a breakdown of the work, not part of the cost (§3).

## 7. Memory and limits

| Runtime | API | Scope | Status |
| --- | --- | --- | --- |
| Browser, cross-origin isolated | `performance.measureUserAgentSpecificMemory()` | whole worker | measured if the API exists in the worker |
| Browser, Chrome | `performance.memory.usedJSHeapSize` | JS heap only, a lower bound (typed arrays excluded) | measured if present |
| Browser, otherwise (usual case; the Lab is not cross-origin isolated) | — | — | **not available** |
| Node CLI | `process.resourceUsage().maxRSS` | the solver process's peak resident memory so far (`high-water`), including the Node runtime | measured |

In the headless Chrome used for the checks, the solver worker exposed no memory API, so the Lab shows memory as *not available*. Memory is measured by the CLI.

**Memory limit.** No browser can cap a worker's memory, and the Lab does not claim to. A trial is marked `memory-limit` only when a *measured* sample taken after a phase exceeds the limit. Every scope above is a lower bound of the worker's true use, so a sample over the limit proves the limit was exceeded. With no memory API, nothing is checked. The CLI also caps each solver process's V8 heap at the limit (`--max-old-space-size`). A process that runs out of heap is recorded as `memory-limit`. Typed arrays are outside that cap. The report records which applied (`memoryLimitEnforcement`: `checked-after-phase` or `js-heap-capped`).

**Time limit.** One limit (seconds) applies to every phase: start, setup, preparation, the cold solve and each prepared solve. When a phase exceeds it, the page terminates the worker and records a `timeout`. The solver's remaining problems then continue in a new worker that prepares again; the restart and its preparation time are recorded. If the solver cannot start or prepare within the limit, its remaining problems are recorded as `not-run` instead of retried. A worker crash is recorded as `crashed`, or as `memory-limit` when the runtime's message says it ran out of memory. **Stop** terminates the active worker and records everything left as `not-run`.

Defaults: 60 s (Level 1), 120 s (Level 2), 900 s (Level 3), 1800 s (Levels 4–5); no memory limit; w = 0.001 s/move; N = 1; Level 5 sets 1 seed and a scramble length of at most 3.

## 8. Level 5

Level 5 runs only on the comparison page, on the compact typed-array model (see [`../algorithms/level5-inner-square-certified-solver.md`](../algorithms/level5-inner-square-certified-solver.md)). Each phase runs in the solver's worker, so the page stays responsive and shows the worker's progress line. The browser check measures this by timing a page evaluation every 5 s (§10). Selecting Level 5 sets one seed and a scramble length of at most 3. The solver then runs its preparation, one cold solve and one prepared solve, each taking minutes.

## 9. Reproduction

```bash
# Lab (http://localhost:5175/lab/compare)
npm run dev:lab

# CLI: one fresh Node process per solver, memory measured
npm run perf:compare -- --system=standard --level=2 --seeds=5 --length=20 \
  --out=research/results/lab-performance/cli-L2-standard.json
npm run perf:compare -- --system=inner-square --level=5 --seeds=1 --length=3
#   options: --algorithms=a,b --time-limit=<s> --memory-limit=<MB>
#            --weight=<s/move> --amortize=<N> --order=listed|reversed|shuffled

# Re-rank a saved report with other settings (no re-measurement)
npm run perf:compare -- --rank=research/results/lab-performance/cli-L2-standard.json --weight=0 --amortize=100

# Tests: cost formula and ranking rules, runner (fake workers), real solvers in fresh processes
npm run test:lab

# Real-browser check (dev server running; headless Chrome, throwaway profile)
node apps/lab/scripts/compare-browser-check.mjs standard 2 20 5 30 research/results/lab-performance/browser-L2-standard.json
```

On the page, **Download report (JSON)** saves the same report format as `--out`. The last finished report of each system and level is also kept in `localStorage`, and the ranking is recomputed from it.

## 10. Results

Measured on 2026-12-12 on an Apple M4 (10 cores, 32 GiB, macOS 26.6.2):
- **CLI:** Node v24.11.0, one process per solver, V8 heap cap 8192 MB.
- **Browser:** headless Chrome 158 on the Vite dev server.

The code is branch `feat/lab-overall-performance` on top of `bc502c9`. Every report is in [`research/results/lab-performance/`](../../research/results/lab-performance/). Any table can be re-rendered with `npm run perf:compare -- --rank=<file> --markdown`. One run per configuration; the scramble length is 20 (3 at Level 5).

### 10.1 Levels 1–2 (CLI, w = 0.001 s/move, N = 1)

Level 1: the only complete solver, `level1-quotient`, solved 5/5 in both systems.

| System | Preparation | Cold first total | Prepared solve (median) | Moves (median) | Memory peak |
| --- | --- | --- | --- | --- | --- |
| standard | 117 ms | 124 ms | 1.25 ms | 23 | 271 MB |
| inner-square | 113 ms | 120 ms | 1.19 ms | 23 | 259 MB |

Level 2, standard (5 ranked seeds, cold seed 6):

| Goal | Rank | Solver | Success | Cost = prep/N + solve + moves·w | Cold first total | Preparation | Prepared solve (median) | Moves (median) | Search per solve (searches / states / candidates) | Memory peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| exact | 1 | `level2-certified` | 5/5 | 3.79 s = 1.17 s + 29 ms + 2.59 s | 1.20 s | 1.17 s | 31 ms | 2695 | 0 / 0 / 0 | 288 MB |
| exact | 2 | `level2-block-restoration` | 5/5 | 5.06 s = 2.18 s + 333 ms + 2.54 s | 2.51 s | 2.18 s | 331 ms | 2633 | not reported | 510 MB |
| exact | 3 | `level2-slice-reduction` | 5/5 | 8.08 s = 6.03 s + 629 ms + 1.42 s | 6.46 s | 6.03 s | 660 ms | 1552 | not reported | 822 MB |
| any-orientation | 1 | `level2-rotation-target` | 5/5 | 3.81 s = 1.16 s + 56 ms + 2.59 s | 1.20 s | 1.16 s | 58 ms | 2695 | 1 / 24 / 24 | 282 MB |
| any-orientation | 2 | `level2-rotation-quotient-search` | 5/5 | 3.83 s = 1.18 s + 61 ms + 2.59 s | 1.23 s | 1.18 s | 64 ms | 2695 | 1 / 468 / 468 | 290 MB |

Level 2, inner-square:

| Goal | Rank | Solver | Success | Cost = prep/N + solve + moves·w | Cold first total | Preparation | Prepared solve (median) | Moves (median) | Search per solve | Memory peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| exact | 1 | `level2-certified` | 5/5 | 4.37 s = 1.09 s + 36 ms + 3.24 s | 1.14 s | 1.09 s | 37 ms | 3354 | 0 / 0 / 0 | 282 MB |
| exact | 2 | `level2-block-restoration` | 5/5 | 4.53 s = 1.20 s + 146 ms + 3.19 s | 1.40 s | 1.20 s | 152 ms | 3309 | not reported | 327 MB |
| exact | 3 | `level2-inner-square-coset` | 5/5 | 8.65 s = 6.02 s + 786 ms + 1.84 s | 6.86 s | 6.02 s | 814 ms | 1979 | not reported | 805 MB |
| any-orientation | 1 | `level2-rotation-target` | 5/5 | 4.14 s = 1.29 s + 57 ms + 2.80 s | 1.38 s | 1.29 s | 51 ms | 2702 | 1 / 24 / 24 | 284 MB |
| any-orientation | 2 | `level2-rotation-quotient-search` | 5/5 | 4.41 s = 1.10 s + 69 ms + 3.24 s | 1.19 s | 1.10 s | 67 ms | 3354 | 1 / 522 / 522 | 292 MB |

The cost columns use the mean over the compared problems. The other time columns show medians.

### 10.2 The ranking depends on w and N

The Level 2 standard report above, re-ranked without measuring again (exact-goal group):

| w (s/move) | N | Order (cost per problem) |
| --- | --- | --- |
| 0 | 1 | `level2-certified` 1.20 s < `level2-block-restoration` 2.52 s < `level2-slice-reduction` 6.66 s |
| 0.001 | 1 | `level2-certified` 3.79 s < `level2-block-restoration` 5.06 s < `level2-slice-reduction` 8.08 s |
| 0.001 | 100 | `level2-slice-reduction` 2.11 s < `level2-certified` 2.63 s < `level2-block-restoration` 2.90 s |
| 0.01 | 1 | `level2-slice-reduction` 20.87 s < `level2-certified` 27.09 s < `level2-block-restoration` 27.96 s |

`level2-slice-reduction` has the most expensive preparation (6 s) and the shortest solutions (1552 moves against 2695). It wins once preparation is shared by many problems, or once moves are expensive.

The any-orientation group at Level 2 inner-square shows the same effect:
- with w = 0, `level2-rotation-quotient-search` (1.17 s) beats `level2-rotation-target` (1.35 s);
- with w = 0.001, `level2-rotation-target` wins (4.14 s against 4.41 s), because its solutions are shorter (2702 moves against 3354).

### 10.3 Levels 3–5 (CLI)

Seeds: 3 ranked seeds at Level 3, 1 at Levels 4–5. The cold-start problem is the next seed.

| Level · system | Solver | Success | Preparation | Cold first total | Prepared solve (median) | Moves (median) | States examined per solve | Memory peak | Cost, w = 0.001 | Cost, w = 0 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3 · standard | `level3-block-restoration` | 3/3 | 8.65 s | 218.31 s | 166.07 s | 328,811 | not reported | 1,902 MB | **486.24 s** | 172.86 s |
| 3 · standard | `level3-slice-reduction` | 3/3 | 5.82 s | 209.53 s | 167.14 s | 340,664 | not reported | 1,652 MB | 497.08 s | **172.57 s** |
| 3 · inner-square | `level3-block-restoration` | 3/3 | 1.49 s | 4.79 s | 2.62 s | 369,636 | not reported | 611 MB | **414.12 s** | 5.09 s |
| 3 · inner-square | `level3-inner-square-certified` | 3/3 | 294 ms | 2.51 s | 1.88 s | 386,750 | 2,079,720 | 542 MB | 429.00 s | **2.63 s** |
| 4 · standard | `level4-block-restoration` | 1/1 | 17.09 s | 142.97 s | 355.78 s | 15,788,443 | not reported | 2,829 MB | **269.4 min** | 372.88 s |
| 4 · standard | `level4-slice-reduction` | 1/1 | 5.16 s | 76.23 s | 157.70 s | 16,004,973 | 23,688,448 | 1,861 MB | 269.5 min | **162.87 s** |
| 4 · inner-square | `level4-inner-square-certified` | 1/1 | 10.74 s | 109.29 s | 211.89 s | 3,927,550 | 48,547,864 | 3,056 MB | **69.2 min** | **222.62 s** |
| 4 · inner-square | `level4-block-restoration` | 1/1 | 12.56 s | 139.46 s | 312.27 s | 3,897,059 | not reported | 5,200 MB | 70.4 min | 324.83 s |
| 5 · inner-square | `level5-inner-square-certified` | 1/1 | 22.82 s | 272.39 s | 131.01 s | 2,594,072 | 396,930 | 3,110 MB | 45.8 min | 153.83 s |

Bold marks rank 1 in its group at that setting. Every solver solved every problem.

- **Moves dominate from Level 3 up.** At w = 0.001 the move term is minutes to hours, so the solver with fewer moves wins. Ranked by computation alone (w = 0), the order reverses at Level 3 inner-square and Level 4 standard.
- **Near ties.** Level 4 standard at w = 0.001 (269.4 against 269.5 min) and Level 3 standard at w = 0 (172.57 against 172.86 s) are within run-to-run noise.
- **Different cold problem.** The cold first total at Levels 4–5 is measured on a different problem than the prepared solve. Level 4 standard's cold problem (seed 2) happens to be easier than seed 1, so its cold total is smaller than its prepared solve.

### 10.4 Cold vs prepared

- `level2-certified` prepares 25 searches (1.9 M states, 3.6 × 10⁸ candidates). Its cold and prepared solves then run **0** searches.
- At Level 5 the cold solve built most of the stabilizer-chain trees:
  - cold solve (seed 2): 9,375 searches and 7.29 M states, 249.5 s;
  - prepared solve (seed 1): 2,094 searches and 0.40 M states, 131.0 s.
- `level1-quotient`: preparation now includes cubing's search initialisation, so its cold solve (about 7 ms) is close to a prepared one (about 1.2 ms). Before that fix, the cold solve took about 100 ms (development log §3.1b).

### 10.5 Browser vs CLI, and order

**Moves and search counts match exactly** in all three browser runs: Level 2 in both systems and Level 5.

**Times differ by up to about 20%,** usually in the browser's favour. For example, Level 5:

| Run | Preparation | Cold first total | Prepared solve |
| --- | --- | --- | --- |
| browser | 20.2 s | 234 s | 106 s |
| CLI | 22.8 s | 272 s | 131 s |

**A near tie flipped.** In the Level 2 inner-square exact group:

| Run | `level2-block-restoration` | `level2-certified` | Ranked first |
| --- | --- | --- | --- |
| browser | 4.34 s | 4.41 s | `level2-block-restoration` |
| CLI | 4.53 s | 4.37 s | `level2-certified` |

That is the size of difference the ranking cannot resolve with one run.

**Memory** is not available in the browser runs: the worker had no memory API.

**The Level 5 page stayed responsive.** The run took 365 s. The page's main thread answered every 5-second probe within 1 ms, and the page raised no exceptions.

**Order did not matter at Level 2.** A reversed-order Level 2 standard run gave the same ranking, with prepared medians within 3% (for example `level2-block-restoration` 331 against 338 ms).

### 10.6 Limits in action

- **Memory limit, 400 MB.** `level2-slice-reduction` peaked at 706 MB of process RSS. All its trials were marked `memory-limit` after the fact, so it ranks below `level2-certified` (275 MB, 2/2) with 0/2 solved. Its JS heap stayed under the 400 MB V8 cap; the excess is outside the JS heap. So the process was not stopped, which is why the report says the limit was checked after each trial and is not a hard cap.
- **Time limit, 3 s.** `level2-slice-reduction`'s preparation (about 6 s) exceeded the limit. The worker was terminated, preparation was recorded as `timeout`, and both problems as `not-run`, with no restart loop. `level2-certified` was unaffected.

## 11. Limits

- Times are wall-clock on one machine, from one run per configuration. Small differences are noise.
- In the browser, memory is not available without cross-origin isolation. The memory limit is checked after each phase only when a reading exists, and is never enforced there.
- In the CLI, memory is the process's peak RSS, including the Node runtime and `tsx` (about 50–100 MB). The heap cap does not cover typed arrays.
- Search counts are missing ("not reported") for the solvers in §6 that use uninstrumented paths, notably the cubing.js-based Level 1 solver and the slice-reduction and block-restoration solvers.
- Success is the solver's own result, as in the CLI benchmark. The harness verifies that each solver received the right input (fingerprint) but does not replay the solution. Replaying millions of moves at Levels 4–5 would cost more than the solve. Most solvers check their own output inside `solve`, and that time is in their solve time. For example, `level2-certified` replays its moves through the model and requires the solved state. The slice-reduction, block-restoration and Level 5 solvers run an independent replay.
- After a timeout the solver is restarted and prepared again. The re-preparation is recorded, but it does not enter the cost, which uses the first preparation.
