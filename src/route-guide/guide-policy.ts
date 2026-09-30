import { Schema, Struct } from "effect";

import { LineClass, lineClasses } from "./line-profile.js";
import type { GuideMetrics } from "./model.js";

/**
 * Tunable levers for route-guide search and ranking.
 *
 * Every alternative is scored as one generalized cost in "metres of bus riding"
 * so that transfers, walking, and detours trade off against each other instead
 * of one factor silently dominating the rest. Defaults live in
 * `config/route-guide-policy.json`; requests may override individual levers
 * within the bounds below for tuning and evaluation.
 */

const bounded = (minimum: number, maximum: number) =>
  Schema.Number.check(Schema.isBetween({ minimum, maximum }));
const boundedInt = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

// Schema construction is pure; clients using only response contracts can omit it.
export const GuidePolicy = /* @__PURE__ */ (() =>
  Schema.Struct({
    /** Cost of each transfer, in metres of riding. ≈ waiting plus the hassle of changing buses. */
    transferPenaltyMeters: bounded(0, 20_000),
    /** Riding metres charged per metre of straight-line walking between stops. */
    walkWeight: bounded(1, 10),
    /** Riding metres charged per metre from the chosen place to a nearby boarding or alighting stop. */
    accessWalkWeight: bounded(1, 10),
    /** Added per line option whose direction label is a fallback rather than a published headsign. */
    directionFallbackPenaltyMeters: bounded(0, 10_000),
    /** Added per letter-suffixed variant line (6V vs 6). */
    variantLinePenaltyMeters: bounded(0, 5_000),
    /** Multiplied by the weak-interchange score (50 − routes served) of each transfer place. */
    transferHubPenaltyMetersPerUnit: bounded(0, 200),
    /** Assumed riding metres per stop when a leg's distance is unknown. */
    unknownRideMetersPerStop: bounded(100, 2_000),
    /** Drop alternatives costlier than best × ratio + slack. */
    maximumCostRatio: bounded(1, 10),
    maximumCostSlackMeters: bounded(0, 20_000),
    /** Keep the fewest-transfer strategy as an option if it is within this looser ratio of the best. */
    fewestTransfersMaximumCostRatio: bounded(1, 10),
    /** Straight-line walks allowed between rides (origin/destination connectors are separate). */
    maximumTransferWalks: boundedInt(0, 3),
    /** A chosen stop also offers stops within this radius (0 disables); the walk is costed and shown. */
    selectedStopNeighborRadiusMeters: bounded(0, 1_000),
    selectedStopNeighborMaximum: boundedInt(0, 8),
    /** Fixed extra cost for using a neighbour instead of the stop the passenger chose. */
    selectedStopNeighborPenaltyMeters: bounded(0, 20_000),
    /**
     * Access distances are rounded to this many metres for ranking and result
     * caching, so nearby pins share results (0 disables). Passengers still see
     * exact distances.
     */
    candidateDistanceQuantumMeters: bounded(0, 200),
    /** Search deeper transfer counts while a deeper strategy could still beat the best cost found. */
    deepenWhileCheaperPossible: Schema.Boolean,
    /** Cap on transfer depths searched beyond the first depth that found a route (latency guard). */
    maximumExtraTransferDepth: boundedInt(0, 3),
    /** Search states held pending per transfer depth (memory guard). */
    searchStateBudget: boundedInt(1_000, 60_000),
    /**
     * States generated per pending-state budget before the search stops early.
     * Above 1, a full queue trades its least promising states for better ones.
     */
    searchWorkRatio: bounded(1, 4),

    // Line-category levers, backed by the route catalog (`public/artifacts/route-catalog/`).
    // Lines missing from the catalog are treated as allowed with no penalty.
    /** Only these line classes may be ridden ("BRT only" = brt-trunk + brt-branch). */
    includedLineClasses: Schema.Array(LineClass),
    /** Per-ride cost by line class, e.g. premium fares or tourist loops. */
    lineClassPenaltyMeters: Schema.Struct(
      Object.fromEntries(
        lineClasses.map((lineClass) => [lineClass, Schema.optionalKey(bounded(0, 20_000))]),
      ) as Record<LineClass, Schema.optionalKey<ReturnType<typeof bounded>>>,
    ),
    /** Per-ride cost for lines that run on limited days or hours (the guide has no clock). */
    limitedServicePenaltyMeters: bounded(0, 20_000),
    /** Skip lines that call at any roadside (non-halte) stop. */
    excludeLinesWithRoadsideStops: Schema.Boolean,
    /** Boarding or alighting at roadside stops: allow, add a cost, or forbid. */
    roadsideStopPolicy: Schema.Literals(["allow", "avoid", "exclude"]),
    /** Per roadside boarding or alighting when `roadsideStopPolicy` is "avoid". */
    roadsideStopPenaltyMeters: bounded(0, 10_000),
  }))();
export interface GuidePolicy extends Schema.Schema.Type<typeof GuidePolicy> {}

export const GuidePolicyOverrides = /* @__PURE__ */ (() =>
  GuidePolicy.mapFields(Struct.map(Schema.optionalKey)))();
export interface GuidePolicyOverrides extends Schema.Schema.Type<typeof GuidePolicyOverrides> {}

/** Code-level fallback; the deployed defaults come from `config/route-guide-policy.json`. */
export const defaultGuidePolicy: GuidePolicy = {
  transferPenaltyMeters: 3_000,
  walkWeight: 3,
  accessWalkWeight: 3,
  directionFallbackPenaltyMeters: 1_500,
  variantLinePenaltyMeters: 200,
  transferHubPenaltyMetersPerUnit: 20,
  unknownRideMetersPerStop: 600,
  maximumCostRatio: 1.6,
  maximumCostSlackMeters: 3_000,
  fewestTransfersMaximumCostRatio: 2.5,
  maximumTransferWalks: 2,
  selectedStopNeighborRadiusMeters: 500,
  selectedStopNeighborMaximum: 4,
  selectedStopNeighborPenaltyMeters: 1_500,
  candidateDistanceQuantumMeters: 25,
  deepenWhileCheaperPossible: true,
  maximumExtraTransferDepth: 1,
  searchStateBudget: 20_000,
  searchWorkRatio: 1.5,
  includedLineClasses: lineClasses,
  lineClassPenaltyMeters: { premium: 6_000, tourist: 8_000, shuttle: 1_500 },
  limitedServicePenaltyMeters: 4_000,
  excludeLinesWithRoadsideStops: false,
  roadsideStopPolicy: "allow",
  roadsideStopPenaltyMeters: 1_000,
};

export const withOverrides = (
  policy: GuidePolicy,
  overrides: GuidePolicyOverrides | undefined,
): GuidePolicy => (overrides === undefined ? policy : { ...policy, ...overrides });

/** Metres of riding, excluding disclosed straight-line walks. */
export const rideMetersFor = (metrics: GuideMetrics, policy: GuidePolicy): number =>
  metrics.journeyDistanceMeters === undefined
    ? (metrics.intermediateStopCount + metrics.boardingCount) * policy.unknownRideMetersPerStop
    : metrics.journeyDistanceMeters - (metrics.straightLineWalkDistanceMeters ?? 0);

/** Generalized cost of an alternative in metres of bus riding. Lower is better. */
export const guideCost = (metrics: GuideMetrics, policy: GuidePolicy): number =>
  rideMetersFor(metrics, policy) +
  metrics.transferCount * policy.transferPenaltyMeters +
  (metrics.straightLineWalkDistanceMeters ?? 0) * policy.walkWeight +
  ((metrics.originCandidateDistanceMeters ?? 0) +
    (metrics.destinationCandidateDistanceMeters ?? 0)) *
    policy.accessWalkWeight +
  metrics.directionAmbiguityCount * policy.directionFallbackPenaltyMeters +
  metrics.variantLinePenalty * policy.variantLinePenaltyMeters +
  metrics.transferHubPenalty * policy.transferHubPenaltyMetersPerUnit +
  (metrics.endpointPenaltyMeters ?? 0) +
  (metrics.servicePenaltyMeters ?? 0);
