# Level 5 Certified Solver for the Inner-Square Move System

`level5-inner-square-certified` solves every reachable state of the Level 5 Menger cube (3,200,000 cells) under the full `inner-square` move system: slices, recursive extensions and slabs, and every legal single-plane square-envelope subset rotation, 2,000,169 atomic moves in total.
Its completeness rests on the [Level 5 certificate](../proofs/inner-square-level5.md); this page describes the implementation. The [development log](../research/level5-development-log.md) records how it was built and why each design choice was made.

## Execution

```sh
npm run bench -- --level=5 --seeds=1 --length=20          # compact model (the Lab's model)
npm run bench -- --level=5 --seeds=1 --length=5 --engine-model   # full engine state; needs a large heap
node --max-old-space-size=24000 --import tsx research/inner-square-expanded/level5/solve-l5.ts 1 direct
```

In the Lab, Level 5 appears on **Moves vs. compute** for the inner-square system. A browser tab cannot hold the engine's Cubie state at Level 5 (about 3.4 GB of JavaScript heap), so the worker scrambles and solves on a compact typed-array model with the same move semantics.
The single-solve page with 3D playback stays at Levels 1–4.

## Why the Level 3/4 design does not scale

The Level 4 solver transports pairs of sites either through dense ordered-pair tables (orbits up to 1,536 sites) or through color pairs of legacy `standard` orbits, which needs the certified Level 4 standard tools.
At Level 5 the two largest inner-square orbits have 482,592 and 458,880 sites (2.3 × 10¹¹ ordered pairs), and no certified Level 5 standard solver exists.
Per-atom `Map`s would also need about 1.7 × 10⁸ entries.

## Data structures

- `mengerGeoGroup.ts`: the typed-array group. A target stores its axis, doubled pivot, legal angles and sorted selected sites. A frame's selection is a contiguous range of a per-axis site ordering, so frames cost no storage. An atom is `(target, angle)`, and its destination is the exact integer rotation of the doubled offset. The same file computes orbits and point holonomy in one weighted union-find pass.
- `mengerGeoTransport.ts`: the site → target incidence (CSR) and exhaustive cheapest-path (Dijkstra) site trees, restricted to atoms that fix given sites. An atom costs 1 + |selection|/8192, so routes avoid huge slices where a few smaller turns do.
- `mengerGeoSignature.ts`: the joint homomorphism Ψ and its image V. Ψ is abelian, so each basis row stores generator exponents mod 4 instead of a nested straight-line program. Normalisation words therefore have at most 12 atoms per row.
- `mengerGeoReduction.ts`: the stabilizer chain, the constructive reduction, and independent replay.
- `innerSquareToolsL5.json`: the certified tool words: one pure 3-cycle per orbit, plus two-site twists for the C3, C4 and D4 orbits.
- `model/geoPuzzleModel.ts`: the compact `PuzzleModel` used by the Lab and by the default CLI run.

## Procedure

1. Read the state as piece sites and rotations (from engine cubies or the compact model).
2. Cancel Ψ: reduce the state's signature in the Z4 basis and apply each generator with its exponent.
3. For each orbit, build its stabilizer chain once:
   - tree A reaches every site from base x;
   - tree B uses only atoms fixing x and reaches every other site from y;
   - tree C uses only atoms fixing x and y and reaches the rest from z.
   
   Then conjugate the orbit's pure 3-cycle onto (x, y, z).
4. Decompose the even permutation of the orbit into 3-cycles (a b c). The tree words give W with W(x, y, z) = (a, b, c), and W⁻¹ T W realises (a b c) exactly. A 2-cycle is paired with the next unsolved site.
5. Clear orientations orbit by orbit with two-site twists transported along trees A and B, using an anchor site. On D4 orbits a final commutator removes the r² residue.
6. Replay every emitted atom over its whole selection from the input state and require the identity.
7. On the engine model, re-judge every distinct emitted atom with the engine's own legality.

There are no search budgets in steps 2–7: every tree is an exhaustive search verified to cover its orbit. Tool discovery (`find-tools-l5.ts`) used budgets only to find words, and `certify-l5.ts` re-checks each stored word.

## Cost

A placement costs `2(|u| + |v| + |q|) + |T|` atoms, where u, v, q are tree paths and T is a commutator of 4 or 8 atoms.
On the largest orbits this measures 80–180 atoms and 1.4–2.5 × 10⁵ replayed cells per placement (`out/L5/transport-cost.json`).
Long-range transport inside a 482,592-site orbit needs slices, so weighting by selection size saves at most about 2× in replay.
The independent replay dominates the run time; it uses an inlined integer loop (`replayGeoAtoms`, about 12 ns per selected-cell update in Node).
Building the context (catalog, group, orbits, incidence, Ψ basis, tools) takes about half a minute in Node.
The solution is kept as an `Int32Array` of atom indices. `output_moves` is materialised only up to 2,000,000 moves.

In the Lab, selecting Level 5 lowers the scramble length to at most 3 and the seed count to 1, and the page shows the worker's progress line.
The overall comparison measures preparation, one cold solve on an extra unranked seed, and one prepared solve, so a Level 5 comparison runs two solves (see [`../research/lab-overall-performance.md`](../research/lab-overall-performance.md)).
`research/inner-square-expanded/level5/browser-check.mjs` drives the comparison page in headless Chrome. On the earlier single-solve page, with a 2-move scramble, the worker built the group in about 8 s and finished the solve in 178 s (2,594,013 moves).

Solutions are not optimal, and the move counts are upper-bound witnesses for individual states, not distances.
