import type { SolverGoal } from '@menger/solver-core';
import type { PerformanceReport, SolverEvaluation, TrialRecord, TrialStatus } from './protocol';

/**
 * Overall cost of one solved problem, in seconds:
 *
 *   preparation / N  +  prepared solve time  +  moves × secondsPerMove
 *
 * `secondsPerMove` prices solution length in the same unit as compute (for
 * example the time to execute one turn); `amortizeOver` (N >= 1) is how many
 * problems share one preparation. Search counts and memory are reported but
 * never added: their cost is already inside the measured times.
 */
export interface CostSettings {
  secondsPerMove: number;
  amortizeOver: number;
}

export interface CostBreakdown {
  preparationShareS: number;
  solveS: number;
  movesS: number;
  totalS: number;
}

export const trialCost = (preparationMs: number, trial: TrialRecord, settings: CostSettings): CostBreakdown | undefined => {
  if (trial.status !== 'solved' || trial.solveMs === undefined || trial.moveCount === undefined) return undefined;
  if (!(settings.amortizeOver >= 1) || !Number.isInteger(settings.amortizeOver)) throw new Error('Amortization must be a positive integer.');
  if (!(settings.secondsPerMove >= 0)) throw new Error('The weight per move must be zero or positive.');
  const preparationShareS = preparationMs / 1000 / settings.amortizeOver;
  const solveS = trial.solveMs / 1000;
  const movesS = trial.moveCount * settings.secondsPerMove;
  return { preparationShareS, solveS, movesS, totalS: preparationShareS + solveS + movesS };
};

const mean = (values: CostBreakdown[]): CostBreakdown => {
  const n = values.length;
  const sum = (key: keyof CostBreakdown) => values.reduce((total, v) => total + v[key], 0) / n;
  return { preparationShareS: sum('preparationShareS'), solveS: sum('solveS'), movesS: sum('movesS'), totalS: sum('totalS') };
};

export interface Standing {
  algorithmId: string;
  goal: SolverGoal;
  /** Competition rank (1, 2, 2, 4) within the goal group; equal ranks are ties or incomparable. */
  rank: number;
  relation: 'ranked' | 'tie' | 'incomparable';
  problems: number;
  solved: number;
  successRate: number;
  failures: Record<Exclude<TrialStatus, 'solved'>, number>;
  /** Mean cost over this solver's own solved problems (display only). */
  ownCost?: CostBreakdown;
  /** Mean cost over the problems every solver of its success tier solved: the ranking basis. */
  comparedCost?: CostBreakdown;
  comparedSeeds: number[];
  basis: string;
}

export interface GoalGroup { goal: SolverGoal; standings: Standing[] }

const preparedTrials = (evaluation: SolverEvaluation, seeds: number[]): Map<number, TrialRecord> => {
  const bySeed = new Map<number, TrialRecord>();
  for (const trial of evaluation.trials) if (trial.kind === 'prepared') bySeed.set(trial.seed, trial);
  // A problem with no prepared record never ran: it counts as not run, never as solved.
  for (const seed of seeds) if (!bySeed.has(seed)) bySeed.set(seed, { seed, kind: 'prepared', status: 'not-run', notes: 'No record.', search: { status: 'unavailable', reason: 'No record.' }, memoryAfter: { status: 'unavailable', reason: 'No record.' }, afterRestart: false });
  return bySeed;
};

/**
 * Ranks solvers that share a goal:
 *  1. higher success rate first (failures, timeouts, memory-limit stops,
 *     crashes and problems never run all count against it, out of every
 *     problem of the comparison);
 *  2. within one success rate, lower mean cost over the problems that every
 *     solver of that rate solved, so a failed problem can never make a
 *     solver look cheaper;
 *  3. equal costs tie; solvers of one rate with no commonly solved problem
 *     are incomparable and share a rank.
 * Solvers with different goals are ranked in separate groups.
 */
export const rankSolvers = (report: PerformanceReport, settings: CostSettings): GoalGroup[] => {
  const seeds = report.spec.seeds;
  const rows = report.evaluations.map((evaluation) => {
    const trials = preparedTrials(evaluation, seeds);
    const preparationMs = evaluation.preparation.ms ?? 0;
    const costs = new Map<number, CostBreakdown>();
    for (const seed of seeds) {
      const cost = evaluation.preparation.status === 'solved' ? trialCost(preparationMs, trials.get(seed)!, settings) : undefined;
      if (cost) costs.set(seed, cost);
    }
    const failures = { failed: 0, timeout: 0, 'memory-limit': 0, crashed: 0, 'not-run': 0 };
    for (const seed of seeds) {
      const status = trials.get(seed)!.status;
      if (status !== 'solved' || !costs.has(seed)) failures[status === 'solved' ? 'failed' : status]++;
    }
    return { evaluation, costs, failures };
  });

  const groups: GoalGroup[] = [];
  for (const goal of [...new Set(rows.map((r) => r.evaluation.goal))]) {
    const members = rows.filter((r) => r.evaluation.goal === goal);
    // Success tiers, best first.
    const tiers = [...new Set(members.map((m) => m.costs.size))].sort((a, b) => b - a);
    const standings: Standing[] = [];
    let nextRank = 1;
    for (const solvedCount of tiers) {
      const tier = members.filter((m) => m.costs.size === solvedCount);
      const common = seeds.filter((seed) => tier.every((m) => m.costs.has(seed)));
      const scored = tier.map((m) => {
        const compared = common.length ? mean(common.map((seed) => m.costs.get(seed)!)) : undefined;
        const own = m.costs.size ? mean([...m.costs.values()]) : undefined;
        return { m, compared, own };
      });
      const comparable = common.length > 0;
      scored.sort((a, b) => (comparable ? a.compared!.totalS - b.compared!.totalS : 0) || a.m.evaluation.algorithmId.localeCompare(b.m.evaluation.algorithmId));
      scored.forEach((entry, index) => {
        const previous = scored[index - 1];
        const tiedWithPrevious = previous !== undefined && (!comparable || previous.compared!.totalS === entry.compared!.totalS);
        const rank = tiedWithPrevious ? standings.at(-1)!.rank : nextRank + index;
        const tiedWithNext = scored[index + 1] !== undefined && (!comparable || scored[index + 1]!.compared!.totalS === entry.compared!.totalS);
        const relation: Standing['relation'] = !comparable && tier.length > 1 ? 'incomparable' : tiedWithPrevious || tiedWithNext ? 'tie' : 'ranked';
        const basis = solvedCount === 0
          ? 'No problem solved: ranked by success rate only.'
          : !comparable && tier.length > 1
            ? `Same success rate as ${tier.length - 1} other solver(s), but no problem all of them solved: incomparable.`
            : tier.length > 1
              ? `Same success rate as ${tier.length - 1} other solver(s); mean cost over the ${common.length} problem(s) all of them solved.`
              : `Mean cost over its ${common.length} solved problem(s).`;
        standings.push({
          algorithmId: entry.m.evaluation.algorithmId, goal, rank, relation,
          problems: seeds.length, solved: solvedCount, successRate: seeds.length ? solvedCount / seeds.length : 0,
          failures: entry.m.failures, ownCost: entry.own, comparedCost: entry.compared, comparedSeeds: common, basis,
        });
      });
      nextRank += tier.length;
    }
    groups.push({ goal, standings });
  }
  return groups;
};
