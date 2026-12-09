# How the Level 5 Inner-Square Solver Was Built

This is the development record behind [the Level 5 proof](../proofs/inner-square-level5.md) and [the Level 5 solver](../algorithms/level5-inner-square-certified-solver.md).
It records the order in which problems appeared, what was tried, what failed, and why each final design choice was made, with the measurements behind them.
It was produced in an AI-assisted session (Claude Code) on 2026-12-08 and 2026-12-09; the provenance rules of the [study notes](inner-square-study.md) apply.
Every result the proof relies on is re-derived by scripts, so this log is context, not evidence.

## 0. Starting point

The question was whether Level 5 of the `inner-square` system was solved and, if not, to solve it and add it to the Lab comparison.
At that point the system was certified only for Levels 2–4 (`out/certificate-L3.json`, `out/certificate-L4.json`).
Level 5 has 20⁵ = 3,200,000 cells on a 243³ lattice.

The Level 4 pipeline would not carry over for four independent reasons, and each became a work stage:

| Level 4 component | Why it fails at Level 5 |
| --- | --- |
| Exhaustive CCD candidate audit (`enumerate.ts`) | One 4,096-cell Level 4 profile took 442 s; Level 5 profiles have up to 32,768 cells and ~9× more pivots. Extrapolated cost: days. |
| `SparseGroup` with one `Map` per atom | Level 4 already uses 8.46M map entries and 1.15 GB; Level 5 projects to over 2 × 10⁸ entries. |
| Pair transport (dense pair tables, or color pairs of standard orbits) | The largest Level 5 orbit has 482,592 sites (2.3 × 10¹¹ ordered pairs). Color pairs would need certified Level 5 *standard* tools for 58,337 orbits, which do not exist. |
| Lab worker on the engine state | The engine's Level 5 inner-square state takes 20 s and 3.4 GB of JavaScript heap. |

## 1. The catalog: from collision search to a radial lemma

**Observation.** Each 90° (or 180°) rotation orbit of a cell, taken as a whole, sweeps the *full* annulus between that cell's minimum and maximum distance from the axis. Each of the four cells covers a quarter, and together they cover every angle.
So whether a moving set collides with a stationary cell depends only on whether their open radial intervals overlap; the exact angle never matters.

**Consequence (radial-interval lemma).** Around a pivot, sort the plane's cells by their radial intervals and merge overlapping intervals into connected components.
The legal moving sets are exactly the unions of components whose cells all have complete rotation orbits. Half-turn-only sets must also have a square envelope.
This replaces the quadratic orbit-versus-orbit CCD oracle with one sort per pivot. The lemma is proved in Section A of the proof.

**Implementation (`level5/radial-catalog.ts`).**
- Pivots are enumerated over a D4 fundamental domain of the plane profile. The profile depends only on which axial digits are zero, so it is symmetric under u → −u, v → −v and u ↔ v.
- Only a disc of cells around each pivot is materialised, bounded exactly by the half-turn closure condition. The first draft used a conservative cut that could wrongly kill legal components; it was replaced by the exact bound before any validation ran.
- A target is stored as its pivot plus the [lo, hi] bounds of its components ("radial rings"). This is exact, because a cell whose interval lies inside a component's span overlaps that component.

**Validation before use.**
- `validate-radial.ts` reproduces all 28 exhaustive CCD profile audits of Levels 2–4, target for target and angle for angle, in about 1 s (the original audit took about 20 min at Level 4).
- `export-radial-catalog.ts` removes the moves the standard system already has (the whole slice, X-axis cell rolls, one-cell slabs) and reproduces the shipped Level 3 and Level 4 catalogs exactly.

**Result.** All 32 Level 5 profiles took 98 s. The catalog adds 434,058 targets and 1,246,014 atomic moves (28,080 targets legal for 180° only; the largest target has 10,240 cells).
The radial file is 4.5 MB (157 kB gzipped), so the engine loads it on demand (`loadMoveSystemData`) and it never enters the Play app's bundle.

## 2. A group that fits in memory

`SparseGroup` stores every atom's site map. `mengerGeoGroup.ts` instead stores each target geometrically: axis, doubled pivot, legal angles, and sorted selected sites.
- A frame's selection is a contiguous range of a per-axis site ordering, so the 1,089 frames (48M selected cells) cost nothing to store.
- An atom is (target, angle), and its destination is the exact integer rotation of the doubled offset.
- Legality of standard blocks and slabs follows from the radial lemma applied layer by layer.

**Checks.**
- `geo-group-audit.ts` shows that at Levels 3 and 4, in both systems, site order, atom ids, every destination and rotation, the orbits and the holonomy orders all equal the engine-validated `SparseGroup`.
- At Level 5 the standard atoms number exactly M₅ = 754,155, the general-level formula of the Level 4 work.
- `engine-agreement-l5.ts` matches all 434,058 ring targets against the engine's own targets. It also applies 80 sampled atoms of every family with the engine's `applyMove` on the full 3.2M-cell state: 307,577 selected cells agree in position and orientation.

**Speed.** The first build took 5 minutes. Profiling showed almost all of it in `isMengerCell` calls while expanding ring cells. Switching to an occupancy array brought it to 16 s, and a digit-mask occupancy test for site generation to about 10 s.

## 3. Orbits, holonomy and the shape of the problem

`geoOrbits` computes position orbits and point holonomy in one weighted union-find pass. Each node carries the rotation accumulated along its path to the root; loop rotations are conjugated into the root frame whenever two trees merge.

| Level 5 | standard | inner-square |
| --- | ---: | ---: |
| Orbits | 58,337 | 14,394 |
| Largest orbit | 6,144 | 482,592 (merges 7,823 standard orbits) |
| H = trivial / C₃ / C₄ / D₄ | 55,268 / 16 / 3,052 / 1 | 13,919 / 16 / 455 / 4 |

The census made the transport problem concrete: two orbits of about 470k sites, several of 25k–94k, and no standard-system certificate to lean on.

## 4. Transport: a stabilizer chain instead of pair tables

**Idea.** A 3-cycle (a b c) only needs some word W with W(x, y, z) = (a, b, c); then W⁻¹ T W realises it exactly.
Such a W can be built from three single-site trees instead of one pair table:
- tree A over all atoms, from x;
- tree B over atoms that fix x, from y;
- tree C over atoms that fix x and y, from z.

The memory is three integers per cell, and since orbits are disjoint the arrays are shared by all orbits.

**Probe (`chain-probe.ts`).** The approach only works if those restricted atom sets are transitive, so this was tested before anything was built on it.
In all 14,394 orbits all three trees reach every site (0 failures). Breadth-first depths are at most 21 (`out/L5/chain-probe.json`).

**A bug caught at Level 4.** The first implementation used the tool's own support as the chain base.
Running the new reduction on Level 4 with the certified Level 4 tools (`reduction-l4-check.ts`) solved seed 1 but failed on seed 2: in orbit 3, tree C reached 92 of 94 sites.
Stabilizer transitivity depends on the base. The fix chooses each orbit's base independently (the probe's choice, with fallbacks among early tree sites) and conjugates the tool onto that base once (`rebasedCycle`).

This also removed two pieces of the Level 3/4 machinery: the three third-point alternatives, and the commutator of two placements. Every 3-cycle is now realised directly.

## 5. The signature image, and an exponential blow-up

`mengerGeoSignature.ts` implements the joint homomorphism Ψ. It reproduces the certified Level 4 |V| exactly.
At Level 5 the 685,443 generator atoms have only 2,053 distinct images, which give 1,275 Z4 rows and |V| = 2^1730.

The row words, kept as nested straight-line programs as in the Level 3/4 code, expanded to up to 524,288 atoms per row.
Ψ is abelian, so a word's image depends only on how often each atom occurs, mod 4. The rows were therefore changed to store a generator → exponent map.
The longest row word dropped to 12 atoms (2,305 across all rows), and a normalising word is now at most a few thousand atoms.

## 6. Tools: a pure 3-cycle and twists for every orbit

**Lemma used.** If two words have supports meeting in exactly one site that both move, their commutator is a pure 3-cycle; as a commutator it also has Ψ = 0.
Most orbits have two small atoms (rings, rolls) meeting in a single cell, which gives 4-atom tools.

**Problems found during discovery (`find-tools-l5.ts`), in order:**
1. **Cube corners (orbit 0).** Only face slices move them, and slices overlap in lines, never in one cell. The Rubik's-cube commutator [R U R′, D] works in Menger form: P = a b a⁻¹ has support a⁻¹(supp b), which meets a third slice in exactly one corner. This gives an 8-atom tool.
2. **Edge-type orbits (106, 212, 215, 266, …) reported "no cycle".** The fallback only looked at the 24 smallest targets per cell, which drops the inner and face slices these orbits need ([r U r′, D]). A thorough fallback over every target up to 40,000 cells, using a site bitmap for the intersections, found every remaining tool.
3. **Speed.** Failures were expensive (one D4 orbit spent 11 minutes in a quotient search before giving up), so discovery was split into 6 parallel shards (`--shard=i/6`) and merged.
4. **Corner twists (C₃).** No atom turns a corner in place, so the twist comes from two pure 3-cycles with the same permutation but different orientations. Their quotient is a pure twist, isolated to two sites by Lemma E.
5. **D4 reflections (orbits 107 and 3167).** Every in-place turn in these orbits is a rotation. Scanning every edge showed that reflection holonomy comes only from slice half-turns and depth-1 block turns (32k–160k cells), which the loop search had excluded. Two corrections were needed:
   - Comparing L T L⁻¹ with its chain-transported copy did not produce a reflection: the parity at the base cancels against a correlated parity at the second cell.
   - The fix was a loop K = L W⁻¹ that fixes x, y and z. Then Q = T K⁻¹ T⁻¹ K twists x, y, z with reflection parities (eₓ+e_y, e_y+e_z, e_z+eₓ). A probe found such K with parities "100" and "110" in abundance, which ruled out a hidden invariant, and Q yields a reflection.
   - The final isolation step also had to scan all targets: the base cells are neighbours, so the 40 smallest atoms at x all touched y or z.

**Result.** All 14,394 orbits have a pure 3-cycle of at most 8 atoms, there are 479 twist tools, and there were zero failures.

## 7. Certification

`certify-l5.ts` re-checks everything from the shipped data:
- catalog hash and M₅;
- every orbit has at least 5 sites;
- every tool's full action, Ψ = 0, and normal-closure connectivity;
- every orbit's stabilizer chain (exhaustive trees);
- every twist's local kind;
- every basis row against its exponents, and every generator's membership in V.

V8's BigInt multiplication is fast enough for an exact group order (482,592! takes 126 ms), so |G| was computed with a product tree: 11,368,508 digits.
The counting lower bound on the worst case is 1,804,220 moves, checked exactly at d−1 and d.
The certificate was run again after the last solver change (cheapest-path trees can choose different chain bases) and gave identical numbers.

## 8. Making solves fast enough

The first Level 5 solve of a 20-move scramble took 28 minutes and was correct: 145,101 cells, 5,202,352 moves, 6.16 × 10¹⁰ replayed cell updates.
Profiling a 5-move scramble showed that placement took 63 s and the independent replay took 457 s (about 30 ns per update).

| Attempt | Outcome |
| --- | --- |
| BFS trees that explore small atoms first on ties | No measurable change. |
| Cheapest-path (Dijkstra) trees, atom cost 1 + size/U (`transport-cost-l5.ts`) | U from 10⁹ down to 512 cut replayed cells per placement by at most about 2× and added moves. Long-range moves in a 482k-site orbit are unavoidable. U = 8192 kept. |
| Buffer method (every 3-cycle through the base x, so tree A is unused) | Rejected: at Level 4 it raised placements by 28% (10,179 → 13,087) and moves from 850k to 1.04M, because cycles opened from the buffer often solve only one piece. |
| 2-cycle partner search | Each 2-cycle rescanned the whole orbit (O(m) each, ~7 × 10⁹ steps after a half-turn slice). Replaced with a forward cursor. |
| Inlined replay loop (`replayGeoAtoms`) | 30 → 12 ns per update. Level 4 200-move check 58 s → 34 s; Level 5 5-move 521 s → 244 s; 20-move 28 min → 345 s. |

## 9. Lab integration

- **Compact model.** `geoPuzzleModel.ts` holds state as piece-site and rotation typed arrays and applies atoms with the replay loop. Its move semantics are the GeoGroup's, which were audited against the engine in Section 2.
- **Scramble pool.** The generic scrambler judges every pool candidate at every step, which is impossible with 2 million atoms. The pool is therefore every frame atom plus a fixed seeded sample of equal size from the extension and ring families, identical in the CLI and the Lab.
- **Worker and pages.** The worker awaits `loadMoveSystemData` and `prepareLevel5`. Level 5 appears only on the comparison page, since the single-solve page needs Cubie state for 3D playback. Selecting Level 5 lowers the scramble length to at most 3 and the seed count to 1, and the page shows the worker's progress line.
- **Browser check.** The Chrome extension did not connect, so `browser-check.mjs` drives a separate headless Chrome (throwaway profile) over the DevTools protocol. The first run did nothing, because the page's desktop guard saw an 800×600 window; emulating 1440×900 fixed it.
- **Result.** The worker built the group in about 8 s and solved a 2-move scramble in 178 s with 2,594,013 moves, shown in the chart and results table.

## 10. Evidence runs

Every run below finished with an independent replay of all emitted atoms back to the identity:

| Input | Cells moved or turned | Moves | Placements | Replayed updates | Time |
| --- | ---: | ---: | ---: | ---: | ---: |
| seed 2, 5-move scramble | 73,437 | 2,888,433 | 52,695 | 1.53 × 10¹⁰ | 244 s |
| seed 1, 20-move scramble | 145,101 | 5,315,306 | 80,829 | 2.18 × 10¹⁰ | 345 s |
| seed 3, 100-move scramble | 1,180,809 | 48,957,803 | 740,818 | 2.08 × 10¹¹ | 3,465 s |
| seed 101, direct full-group state | 3,186,090 | 113,475,150 | 1,586,949 | 4.45 × 10¹¹ | 6,778 s |

The direct state is built from the group description with no scramble word: a uniform even permutation and zero-sum orientations on every orbit, then a random element of V.
Its first version was rejected by the solver with "orientation leaves point holonomy". The generator had moved pieces of trivial-holonomy orbits without giving them their forced orientations, so the state was genuinely unreachable and the rejection was correct. The generator was fixed and the rerun solved the state.

## 11. Limitations and open problems

- Solutions are constructive, not short: millions of moves for a 20-move scramble, and about 35 moves per displaced cell on the direct state. Shared setups (Section J of the Level 3/4 document) and a hierarchical treatment of the giant orbits are the obvious next steps.
- The counting bound is a lower bound on the worst case; God's number at Level 5 is open.
- The completeness theorem is still verified level by level. A proof that stabilizer chains and tools exist for every n remains open.
- Process note: shell waits written as `until ! pgrep -f "<script name>"` match their own command line and never exit. Use a bracketed pattern such as `pgrep -f "[s]olve-l5"`.

## 12. Files and reproduction

| Stage | Script(s) | Output |
| --- | --- | --- |
| Catalog | `validate-radial.ts`, `enumerate-l5.ts`, `export-radial-catalog.ts` | `out/L5/radial-*.json`, `catalog-report.json`, `packages/engine/src/data/innerSquareCatalogL5.json` |
| Group audit | `geo-group-audit.ts`, `engine-agreement-l5.ts` | `geo-group-audit.json`, `engine-agreement.json` |
| Census, chains | `census-l5.ts`, `chain-probe.ts` | `census.json`, `chain-probe.json` |
| Signature | `signature-l5.ts` | `signature.json` |
| Tools | `find-tools-l5.ts --shard=i/6`, `merge-tools-l5.ts` | `tools-L5.json`, `find-tools-report*.json`, `packages/solver-core/src/algorithms/innerSquareToolsL5.json` |
| Certificate | `certify-l5.ts` | `out/certificate-L5.json`, `certify.log` |
| Solver checks | `reduction-l4-check.ts`, `solve-l5.ts`, `transport-cost-l5.ts`, `browser-check.mjs` | `reduction-l4-check.json`, `solve-*.json`, `transport-cost.json`, `browser-check.json` |

All of these live in `research/inner-square-expanded/level5/` and `research/inner-square-expanded/out/L5/`.
`npm run audit:inner-square:l5`, `npm run prove:inner-square:l5` and `npm run verify:inner-square:l5` run the main chain.
