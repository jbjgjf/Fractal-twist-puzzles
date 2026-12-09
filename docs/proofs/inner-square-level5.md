# Level 5 of the Inner-Square Move System: Exhaustive Catalog, Certificate, and Complete Solver

This document extends [the Level 3/4 treatment](inner-square-completeness.md) to Level 5 (3,200,000 cells).
The move model, metric (each 90°, −90° and 180° turn of a legal target is one atomic move), the joint signature Ψ and the conditional completeness theorem are those of that document.
Level 5 changes three things:

- how the catalog is proved exhaustive;
- how sites are transported inside very large orbits;
- how the signature image is realised by words.

Scripts are in `research/inner-square-expanded/level5/`, and outputs are in `research/inner-square-expanded/out/L5/` and `out/certificate-L5.json`.
The [development log](../research/level5-development-log.md) records how these methods were found, including the approaches that failed.

## A. The radial-interval lemma and the exhaustive catalog

Work in one layer, in in-plane coordinates relative to a candidate pivot, doubled so that every cell centre is an integer point (X, Y). The distances from the axis to the points of that unit cell fill the closed interval [√a/2, √b/2] with

\[
 a=\max(|X|-1,0)^2+\max(|Y|-1,0)^2,\qquad b=(|X|+1)^2+(|Y|+1)^2 .
\]

**Lemma A.** Let S be a nonempty union of complete rotation orbits (four cells for a quarter turn, two for a half turn, one for a cell on the axis) about the pivot. Rotating S sweeps through the interior of a stationary same-layer cell q if and only if the open interval (a_q, b_q) meets (a_m, b_m) for some m ∈ S.

*Proof.* "Only if" is the annulus separation of `exact-sweep-certificate.ts`: rotation preserves distance to the axis, and interior points of a cell lie strictly between its radial bounds.
"If": suppose the interval of q meets that of m in a nonempty open interval J. The interior of q is connected and open, so it contains a point p with |p| ∈ J, and an open neighbourhood U of p with radii in J. The interior of m likewise contains points at every radius of J.
The four (or two) cells of m's orbit start at rotations of m by multiples of the turn angle. Each sweeps its own sector, and together they cover every rotation angle of m. So some cell of the orbit passes through U at some instant with interior overlap, which is a collision.
Cells in other layers meet the moving body only on boundary faces. ∎

Consequently, around each pivot the legal moving sets are exactly the nonempty unions of connected components of the open-interval overlap graph of the plane's cells, where every cell of each chosen component has a complete orbit.
Quarter-turn unions are D4-symmetric, so their envelope is automatically a centred square. Half-turn-only unions are point-symmetric and must also pass the square-envelope test of the model.
Components come from one sort of the cells by a: a cut occurs exactly where a reaches the running maximum of b.
Pivots are enumerated over a D4 fundamental domain of the plane profile (the profile depends only on digit zero-ness), and the cells that can matter are bounded exactly by the half-turn closure condition.

`radial-catalog.ts` implements this. `validate-radial.ts` reproduces, target for target and angle for angle, all 28 exhaustive CCD profile audits of Levels 2–4.
`export-radial-catalog.ts` removes the single-layer moves the standard system already has and reproduces the shipped Level 3 and Level 4 catalogs exactly.
At Level 5 the 32 profiles take about 98 s, compared with about 20 min for the CCD audit at Level 4 alone.

| Level 5 catalog | Value |
| --- | ---: |
| Additional targets / additional atomic moves | 434,058 / 1,246,014 |
| Additional targets legal for 180° only | 28,080 |
| Largest additional target | 10,240 cells |
| Standard atomic moves (= M₅ of the Level 4 general formula) | 754,155 |
| All legal atomic moves | 2,000,169 |

The catalog is stored in radial form: a target is a pivot plus the [lo, hi] bounds of its components.
It is exact because a plane cell whose interval lies inside a component's span overlaps that component, so it belongs to it.
The file is `packages/engine/src/data/innerSquareCatalogL5.json` (4.5 MB, 157 kB gzipped), loaded on demand.

## B. Typed-array group and its audit

`mengerGeoGroup.ts` stores targets geometrically and computes atoms by exact integer rotation of doubled offsets.
The legality of standard blocks and slabs follows from Lemma A applied layer by layer, because each body layer is a union of quarter-turn orbits.
`geo-group-audit.ts` compares this group with the engine-validated `SparseGroup` at Levels 3 and 4 in both systems. Site order, atom ids, every selected-cell destination and rotation, orbits and holonomy orders all agree.
At Level 5, `engine-agreement-l5.ts` compares all 434,058 ring targets with the engine's own targets (id, pivot, cell count, selector). It also applies a seeded sample of atoms from all four families with the engine's `applyMove` on the full 3.2M-cell state and compares every selected cell's destination and orientation.

## C. Census

| Level 5 | `standard` | `inner-square` |
| --- | ---: | ---: |
| Position orbits | 58,337 | 14,394 |
| Largest orbit | 6,144 | 482,592 |
| Point holonomy H (trivial / C₃ / C₄ / D₄) | 55,268 / 16 / 3,052 / 1 | 13,919 / 16 / 455 / 4 |

The two largest inner-square orbits (482,592 and 458,880 sites) merge 7,823 and 9,244 standard orbits.
Dense ordered-pair tables (2.3 × 10¹¹ states) are out of reach, and no certified Level 5 standard solver exists to provide color-pair transport as in Section D.1 of the Level 3/4 document.

## D. Stabilizer-chain transport

For an orbit O and sites x, y, let A be the set of legal atoms, A_x the atoms whose action fixes x, and A_{x,y} the atoms fixing both.

**Lemma D.** Suppose ⟨A⟩ acts transitively on O, ⟨A_x⟩ transitively on O∖{x}, and ⟨A_{x,y}⟩ transitively on O∖{x,y}. Then for every ordered triple (a, b, c) of distinct sites of O there is a word W with W(x) = a, W(y) = b and W(z) = c.
Such a W is obtained from three exhaustive single-site trees (the implementation uses cheapest-path trees that charge each atom by its selection size; any spanning tree works): u from tree A with u(x) = a; v from tree B (atoms of A_x) with v(y) = u⁻¹(b); and q from tree C (atoms of A_{x,y}) with q(z) = v⁻¹u⁻¹(c). Then W = u ∘ v ∘ q.

*Proof.* v fixes x and q fixes x and y, so W(x) = u(x) = a, W(y) = u(v(y)) = b and W(z) = u(v(q(z))) = c. ∎

If T is a pure 3-cycle x → y → z, then W⁻¹ T W (applied left to right) is the pure 3-cycle a → b → c, with Ψ(W⁻¹TW) = Ψ(T).
So every 3-cycle of O is realised directly. This needs neither the three third-point alternatives nor a commutator of two placements.
The hypotheses of Lemma D imply 3-transitivity, so the conjugates of T generate Alt(O). The normal-closure connectivity check is kept as an independent second witness.

Each tree is an exhaustive search over its orbit. `GeoChain.ensureOrbit` takes x as the orbit's first site and y, z as the first sites reached by trees A and B, trying further early tree sites only if a stabilizer tree is not transitive.
A base that is not transitive is never used, so no search budget enters the proof. Memory is six integers per cell, because orbits are disjoint.
At Level 5 every one of the 14,394 orbits has a transitive base. With breadth-first trees the depths are at most 21 (`out/L5/chain-probe.json`).

## E. Tools

**Lemma E.** If words P, Q have supports (all sites whose position or orientation they may change) meeting in exactly one site p that both move, then P Q P⁻¹ Q⁻¹ moves exactly three sites, cyclically. If instead P fixes the position of its support's common site p and only turns it, the commutator turns exactly p and one other site, with no position change. Every commutator has Ψ = 0.

Tools found by `find-tools-l5.ts`:

- **3-cycles.** Most orbits have two atoms meeting in one moved cell. Orbits moved only by slices use P = a b a⁻¹ against an atom c: the commutator [R U R′, D] of Rubik's cube in Menger form. Its support is a⁻¹(supp b), which meets supp c in exactly one cell.
- **C₄ twists.** [r, m], where r turns a cell in place (a cell roll or a ring centred on it).
- **C₃ and D₄-reflection twists.** Quotients of equal-permutation conjugates of a pure 3-cycle, or a holonomy loop L = (path x → s) · g · (path x → g(s))⁻¹ with reflection holonomy, compared with the chain-transported conjugate. The resulting position-fixing twist is then isolated by Lemma E.

`certify-l5.ts` rejects any word whose full action, Ψ or local kind is wrong.

## F. Signature image with exponent rows

Ψ takes values in an abelian group, so Ψ(word) depends only on how many times each atom occurs, modulo 4.
Each basis row of V therefore records a generator → exponent map instead of a straight-line program.
Row operations add these maps mod 4, and a normalising word lists each generator with its exponent.
With the nested straight-line programs of the Level 3/4 implementation, Level 5 rows expanded to words of up to 524,288 atoms; with exponent rows the longest has 12.
`signature-l5.ts` reproduces the certified Level 4 |V| = 2^{240} with this implementation.
At Level 5, the 2,053 distinct images of the 685,443 generator atoms give 1,275 rows (455 order-4 pivots, 820 order-2 pivots), so |V| = 2^{1730}.

## G. Certificate

`certify-l5.ts` re-derives everything below from the shipped catalog and tool data, without discovery search, and writes `research/inner-square-expanded/out/certificate-L5.json`:

| Level 5 `inner-square` certificate | Value |
| --- | ---: |
| Legal atomic moves (standard + additional) | 2,000,169 (754,155 + 1,246,014) |
| Targets | 685,443 |
| Position orbits / largest | 14,394 / 482,592 |
| Orbits with a pure 3-cycle of Ψ = 0 and connected normal closure | 14,394 (longest tool word: 8 atoms) |
| Orbits with a transitive stabilizer chain (exhaustive trees) | 14,394 |
| Two-site orientation tools (C₃, C₄, D₄ rotation and reflection) | 479 |
| Distinct generator images / Z4 rows (order 4 / order 2 pivots) | 2,053 / 1,275 (455 / 820) |
| Order of the joint signature image \|V\| | 2^{1730} |
| Decimal digits of the exact group order \|G\| | 11,368,508 |
| Counting lower bound on the worst-case shortest solution | 1,804,220 moves |

The group order is

\[
 |G|=|V|\prod_O\frac{m_O!}{2}\,\frac{|H_O|^{m_O}}{|H_O/[H_O,H_O]|},
\]

computed exactly with a product tree in big-integer arithmetic. Its SHA-256 is in the certificate.
The counting bound is the least d for which the number of words of length at most d, (M^{d+1}-1)/(M-1) with M = 2,000,169, reaches |G|. It is checked exactly at d−1 and d.
As in the Level 3/4 document it is a lower bound on the worst case, not a statement about any particular state.

Because every hypothesis of the conditional completeness theorem holds at Level 5, with Lemma D in place of pair tables and color-pair transport, a state is reachable exactly when it preserves every orbit, its local orientations lie in H_O, and Ψ(x) ∈ V. The constructive algorithm solves every such state.

## H. Solver and evidence

`level5-inner-square-certified` implements Section D of the Level 3/4 document with the transport of Lemma D and the normalisation of Section F. Every emitted atom is replayed over its whole selection from the input state.
The same reduction, run at Level 4 with the certified Level 4 tools (`reduction-l4-check.ts`), solves seeded scrambles of 20 to 1,000 moves exactly.

Level 5 runs (`solve-l5.ts`, compact model, scrambles from the solver's seeded pool; every solution was replayed independently to the identity; times are wall-clock on one machine with other jobs running):

| Input | Cells moved or turned | Moves | 3-cycle placements | Replayed cell updates | Time |
| --- | ---: | ---: | ---: | ---: | ---: |
| seed 2, 5-move scramble | 73,437 | 2,888,433 | 52,695 | 1.53 × 10¹⁰ | 244 s |
| seed 1, 20-move scramble | 145,101 | 5,315,306 | 80,829 | 2.18 × 10¹⁰ | 345 s |
| seed 3, 100-move scramble | 1,180,809 | 48,957,803 | 740,818 | 2.08 × 10¹¹ | 3,465 s |
| seed 101, direct full-group state (no scramble word) | 3,186,090 | 113,475,150 | 1,586,949 | 4.45 × 10¹¹ | 6,778 s |
| Lab, headless Chrome, seed 1, 2-move scramble | — | 2,594,013 | — | — | 178 s |

The direct state is built from the group description, with no scramble word. It has a uniform even permutation and zero-sum orientations on every orbit, multiplied by a random element of V, so every orbit is disturbed. The 2-move Lab run used `browser-check.mjs` on the real comparison page.

Move counts are upper-bound witnesses for individual states; the solver is not optimal.
Unconditional general-n theorems, God's number, and catalogs beyond Level 5 remain open.
