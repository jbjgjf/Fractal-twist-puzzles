/**
 * Search-effort counters. Search primitives (pair BFS tables, bidirectional
 * pair searches, transport trees, tuple searches, beam searches) add to them
 * as they run; a harness reads the counters before and after a solve and
 * reports the difference. The counters are per JavaScript realm, so solvers
 * measured in separate workers never share them.
 *
 * A counter delta is only meaningful for a solver whose every search path is
 * instrumented: see `SolverAlgorithm.searchMetricsIn`. For any other solver
 * the harness reports the metrics as "not reported", never as zero.
 */
export interface SearchCounters {
  /** Independent search runs: one per BFS table, pair search, tree or beam search. */
  searches: number;
  /** States (sites, site pairs, tuples or puzzle states) that a search settled or expanded. */
  statesExamined: number;
  /** Candidate moves (generator applications or scored placements) a search evaluated. */
  candidateEvaluations: number;
}

const counters: SearchCounters = { searches: 0, statesExamined: 0, candidateEvaluations: 0 };

/** Records one finished search run. */
export const recordSearch = (statesExamined: number, candidateEvaluations: number): void => {
  counters.searches += 1;
  counters.statesExamined += statesExamined;
  counters.candidateEvaluations += candidateEvaluations;
};

export const readSearchCounters = (): SearchCounters => ({ ...counters });

export const searchCountersSince = (before: SearchCounters): SearchCounters => ({
  searches: counters.searches - before.searches,
  statesExamined: counters.statesExamined - before.statesExamined,
  candidateEvaluations: counters.candidateEvaluations - before.candidateEvaluations,
});
