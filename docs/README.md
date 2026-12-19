# Documentation index

- [`architecture/overview.md`](architecture/overview.md) — how `packages/*` and `apps/*` fit together and why.
- [`architecture/interaction-architecture.md`](architecture/interaction-architecture.md) — turn-target generation, interaction tiers, keyboard grammar.
- [`adr/`](adr/) — architecture decision records, one file per significant decision.
- [`algorithms/`](algorithms/) — one doc per solver algorithm.
- [`proofs/`](proofs/) — completeness proofs as LaTeX papers (Level 2 and Level 3), with the commands that re-run their machine checks.
- [`proofs/level4-completeness.md`](proofs/level4-completeness.md) — Level 4 completeness, exact group order, diameter bounds and a general-level legal-move formula.
- [`algorithms/level4-slice-reduction-solver.md`](algorithms/level4-slice-reduction-solver.md) — the full Level 4 solver, pair transport, verification and browser policy.
- [`research/level4-results.md`](research/level4-results.md) — numerical certificates, full-generator runs, direct all-orbit construction and limits of the conclusions.
- [`research/level4-handoff.md`](research/level4-handoff.md) — code map, reproduction and continuation notes.
- [`algorithms/recursive-fractal-reduction.md`](algorithms/recursive-fractal-reduction.md) — recursive L4 → L3 → L2 → L1 solver: keep what coarse moves explain, re-seat only torn cells, recurse on the block arrangement. Standard and inner-square move systems.
- [`research/benchmarking.md`](research/benchmarking.md) — benchmark methodology, the CLI, and how to add a new experiment.
- [`research/lab-overall-performance.md`](research/lab-overall-performance.md) — the Lab's overall solver comparison: phases and what each time includes, cost formula, ranking rules, search and memory metrics, limits, reproduction and results ([development log](research/lab-overall-performance-development-log.md)).
- [`research/level3-solver-completion-audit.md`](research/level3-solver-completion-audit.md) — independent Level 3 completion audit, browser-safety changes, and current Level-n God's-number bounds.
- [`play/overview.md`](play/overview.md) — the Play app's source layout and where its docs live.
- [`play/vicsek-rotation-system.md`](play/vicsek-rotation-system.md) — the Vicsek Twist page (`/vicsek`): layers, square turn targets per layer, catalog sizes for Levels 1–3, keyboard and touch controls.

## Current Research Focus: The Inner-Square Move System

- [`research/inner-square-study.md`](research/inner-square-study.md) — research questions, comparison methodology across the full generator set, evidence toward ISEF, and limitations.
- [`proofs/inner-square-completeness.md`](proofs/inner-square-completeness.md) — new orbits, joint signature, constructive completeness, and exact group orders for Levels 3 and 4.
- [`research/isef-research-brief.md`](research/isef-research-brief.md) — English research brief, established results and open work.
- [`research/inner-square-results.md`](research/inner-square-results.md) — held-out seed comparisons regenerated from raw data.
- [`algorithms/inner-square-certified-solver.md`](algorithms/inner-square-certified-solver.md) — implementation, block restoration and Variant D, and CLI and Lab usage.
- [`algorithms/recursive-fractal-reduction.md#inner-square-move-system`](algorithms/recursive-fractal-reduction.md#inner-square-move-system) — the recursive solver on the inner-square system: standard block recursion, certified residual.
- [`proofs/inner-square-level5.md`](proofs/inner-square-level5.md) — Level 5: radial-interval lemma and exhaustive catalog, stabilizer-chain transport, certificate (exact |G|, 11,368,508 digits) and complete solver.
- [`algorithms/level5-inner-square-certified-solver.md`](algorithms/level5-inner-square-certified-solver.md) — the Level 5 solver, its typed-array group and the Lab's compact model.
- [`research/level5-development-log.md`](research/level5-development-log.md) — how the Level 5 solver was built: each obstacle, failed attempts, measurements and design decisions.

The earlier Level 3 and Level 4 documents above establish results for the `standard` move system. Both the Lab and the CLI now default to `inner-square`.
