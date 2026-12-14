import { Effect } from "effect";

import type { StopId } from "../domain/transit/ids.js";
import type { TransitPlaceId } from "../discovery/transit/ids.js";
import {
  canAlight,
  directionLabelForBoarding,
  type GuideGraph,
  type GuidePattern,
  placeIdForStop,
  stopDistanceMeters,
  type TransferEdge,
} from "./graph.js";
import { defaultGuidePolicy, type GuidePolicy } from "./guide-policy.js";
import { GuideAlternativeId } from "./ids.js";
import {
  GuideSearchExceeded,
  type GuideAlternative,
  type GuideMetrics,
  type InterchangeableRideStep,
  type LineOption,
  type PlaceRef,
  type RouteGuideQuery,
  type RouteGuideResult,
  type StraightLineWalk,
  type TransferEvidence,
  type TransferInstruction,
  type TransitPlaceCandidate,
} from "./model.js";
import { compareAlternatives, selectPassengerAlternatives } from "./itinerary-policy.js";
import { makeMinMaxHeap } from "./min-max-heap.js";

export { compareAlternatives } from "./itinerary-policy.js";

export interface RawRideLeg {
  readonly pattern: GuidePattern;
  readonly boardStopId: StopId;
  readonly boardSequence: number;
  readonly alightStopId: StopId;
  readonly alightSequence: number;
}

export interface RawPath {
  readonly originPlaceId: string;
  readonly destinationPlaceId: string;
  readonly originDistance?: number;
  readonly destinationDistance?: number;
  readonly endpointPenalty?: number;
  readonly originWalk?: TransferEdge;
  readonly destinationWalk?: TransferEdge;
  readonly legs: ReadonlyArray<RawRideLeg>;
  readonly transferEdges: ReadonlyArray<TransferEdge>;
}

interface SearchState {
  readonly stopId: StopId;
  readonly originPlaceId: string;
  readonly originDistance?: number;
  readonly originPenalty: number;
  readonly originWalk?: TransferEdge;
  readonly transfersUsed: number;
  readonly straightLineWalksUsed: number;
  readonly legs: ReadonlyArray<RawRideLeg>;
  readonly transferEdges: ReadonlyArray<TransferEdge>;
  readonly boardedRouteIds: ReadonlyArray<string>;
  /** Place sequence already traversed, with adjacent duplicates collapsed. */
  readonly visitedPlaceIds: ReadonlyArray<string>;
  readonly riddenStopCount: number;
  readonly riddenDistanceMeters: number | undefined;
  readonly straightLineWalkDistanceMeters: number;
  readonly transferHubPenalty: number;
  readonly servicePenalty: number;
}

const intermediateStopIdsForLeg = (leg: RawRideLeg): ReadonlyArray<StopId> =>
  leg.pattern.stopIds.slice(leg.boardSequence + 1, leg.alightSequence);

const compareLineNames = (left: string, right: string) => {
  const leftNum = Number.parseInt(left, 10);
  const rightNum = Number.parseInt(right, 10);
  const leftIsNum = !Number.isNaN(leftNum) && /^\d/.test(left);
  const rightIsNum = !Number.isNaN(rightNum) && /^\d/.test(right);
  if (leftIsNum && rightIsNum && leftNum !== rightNum) return leftNum - rightNum;
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
};

const placeRef = (graph: GuideGraph, stopId: string): PlaceRef | undefined => {
  const placeId = placeIdForStop(graph, stopId);
  const place = placeId === undefined ? undefined : graph.placesById.get(placeId);
  const stop = graph.stopsById.get(stopId);
  if (placeId === undefined || place === undefined || stop === undefined) return undefined;
  return {
    transitPlaceId: placeId as TransitPlaceId,
    placeName: place.primaryName,
    member: {
      stopId: stop.id,
      stopName: stop.name,
      ...(stop.platformCode === undefined ? {} : { platformCode: stop.platformCode }),
    },
  };
};

const intermediatePlacesForLeg = (graph: GuideGraph, leg: RawRideLeg) => {
  const places: Array<{ transitPlaceId: TransitPlaceId; placeName: string }> = [];
  const seen = new Set<string>();
  const boardPlaceId = placeIdForStop(graph, leg.boardStopId);
  const alightPlaceId = placeIdForStop(graph, leg.alightStopId);
  for (const stopId of intermediateStopIdsForLeg(leg)) {
    const placeId = placeIdForStop(graph, stopId);
    const place = placeId === undefined ? undefined : graph.placesById.get(placeId);
    if (placeId === undefined || place === undefined) continue;
    if (placeId === boardPlaceId || placeId === alightPlaceId) continue;
    if (seen.has(placeId)) continue;
    seen.add(placeId);
    places.push({ transitPlaceId: placeId as TransitPlaceId, placeName: place.primaryName });
  }
  return places;
};

const toLineOption = (graph: GuideGraph, leg: RawRideLeg): LineOption => ({
  routeId: leg.pattern.routeId as LineOption["routeId"],
  passengerLineName: leg.pattern.passengerLineName,
  patternId: leg.pattern.patternId as LineOption["patternId"],
  directionLabel: directionLabelForBoarding(leg.pattern, leg.boardSequence),
  directionLabelAuthority: leg.pattern.direction.authority,
  directionEvidenceClassification: leg.pattern.evidence.classification,
  intermediatePlaces: intermediatePlacesForLeg(graph, leg),
  ...(leg.pattern.geometryId === undefined
    ? {}
    : { geometryId: leg.pattern.geometryId as LineOption["geometryId"] }),
});

const transferEvidence = (edge: TransferEdge): TransferEvidence => {
  if (edge.evidence._tag === "SameStop") {
    return { _tag: "SameStop", stopId: edge.fromStopId };
  }
  if (edge.evidence._tag === "SourceStation") {
    return {
      _tag: "SourceStation",
      parentStopId: edge.evidence.parentStopId,
      fromStopId: edge.fromStopId,
      toStopId: edge.toStopId,
    };
  }
  if (edge.evidence._tag === "StraightLineWalk") {
    return {
      _tag: "StraightLineWalk",
      fromStopId: edge.fromStopId,
      toStopId: edge.toStopId,
      distanceMeters: edge.evidence.distanceMeters,
    };
  }
  return {
    _tag: "PublishedTransfer",
    fromStopId: edge.fromStopId,
    toStopId: edge.toStopId,
    kind: edge.evidence.kind,
  };
};

const isStraightLineWalk = (
  edge: TransferEdge,
): edge is TransferEdge & {
  readonly evidence: { readonly _tag: "StraightLineWalk"; readonly distanceMeters: number };
} => edge.evidence._tag === "StraightLineWalk";

const straightLineWalkFor = (
  graph: GuideGraph,
  edge: TransferEdge | undefined,
): StraightLineWalk | undefined => {
  if (edge === undefined || !isStraightLineWalk(edge)) return undefined;
  const from = placeRef(graph, edge.fromStopId);
  const to = placeRef(graph, edge.toStopId);
  if (from === undefined || to === undefined) return undefined;
  return { from, to, distanceMeters: edge.evidence.distanceMeters };
};

/** Category levers: excluded classes and, optionally, lines with roadside stops. */
const lineAllowed = (graph: GuideGraph, policy: GuidePolicy, pattern: GuidePattern): boolean => {
  const profile = graph.lineProfileByRouteId.get(pattern.routeId);
  if (profile === undefined) return true;
  if (!policy.includedLineClasses.includes(profile.lineClass)) return false;
  return !(policy.excludeLinesWithRoadsideStops && profile.roadsideStops > 0);
};

const stopAllowed = (graph: GuideGraph, policy: GuidePolicy, stopId: string): boolean =>
  policy.roadsideStopPolicy !== "exclude" || graph.stopInfrastructureById.get(stopId) !== "r";

/** Ranking-only cost of riding this leg: line class, limited service, roadside stops. */
const ridePenaltyMeters = (graph: GuideGraph, policy: GuidePolicy, leg: RawRideLeg): number => {
  const profile = graph.lineProfileByRouteId.get(leg.pattern.routeId);
  let penalty = 0;
  if (profile !== undefined) {
    penalty += policy.lineClassPenaltyMeters[profile.lineClass] ?? 0;
    if (profile.limitedDays || profile.limitedHours) penalty += policy.limitedServicePenaltyMeters;
  }
  if (policy.roadsideStopPolicy === "avoid")
    for (const stopId of [leg.boardStopId, leg.alightStopId])
      if (graph.stopInfrastructureById.get(stopId) === "r")
        penalty += policy.roadsideStopPenaltyMeters;
  return penalty;
};

const servicePenaltyMeters = (
  graph: GuideGraph,
  policy: GuidePolicy,
  legs: ReadonlyArray<RawRideLeg>,
): number => legs.reduce((total, leg) => total + ridePenaltyMeters(graph, policy, leg), 0);

const rideDistanceMeters = (leg: RawRideLeg): number | undefined =>
  rideDistanceBetween(leg.pattern, leg.boardSequence, leg.alightSequence);

const rideDistanceBetween = (
  pattern: GuidePattern,
  boardSequence: number,
  alightSequence: number,
): number | undefined => {
  const boardDistance = pattern.cumulativeDistanceMeters[boardSequence];
  const alightDistance = pattern.cumulativeDistanceMeters[alightSequence];
  const boardUnknown = pattern.cumulativeUnknownDistanceCount[boardSequence];
  const alightUnknown = pattern.cumulativeUnknownDistanceCount[alightSequence];
  if (
    boardDistance === undefined ||
    alightDistance === undefined ||
    boardUnknown === undefined ||
    alightUnknown === undefined ||
    alightUnknown > boardUnknown
  )
    return undefined;
  return alightDistance - boardDistance;
};

const journeyDistanceMeters = (path: RawPath): number | undefined => {
  let distanceMeters = 0;
  for (const leg of path.legs) {
    const distance = rideDistanceMeters(leg);
    if (distance === undefined) return undefined;
    distanceMeters += distance;
  }
  for (const edge of [path.originWalk, ...path.transferEdges, path.destinationWalk]) {
    if (edge !== undefined && isStraightLineWalk(edge))
      distanceMeters += edge.evidence.distanceMeters;
  }
  return Math.round(distanceMeters);
};

const straightLineWalkDistanceMeters = (path: RawPath): number =>
  [path.originWalk, ...path.transferEdges, path.destinationWalk].reduce(
    (distanceMeters, edge) =>
      edge !== undefined && isStraightLineWalk(edge)
        ? distanceMeters + edge.evidence.distanceMeters
        : distanceMeters,
    0,
  );

const transferHubPenaltyForStop = (graph: GuideGraph, stopId: StopId): number => {
  const placeId = placeIdForStop(graph, stopId);
  const place = placeId === undefined ? undefined : graph.placesById.get(placeId);
  return Math.max(0, 50 - (place?.servedRouteIds.length ?? 0));
};

const transferHubPenaltyForPath = (graph: GuideGraph, path: RawPath): number =>
  path.legs
    .slice(0, -1)
    .reduce((penalty, leg) => penalty + transferHubPenaltyForStop(graph, leg.alightStopId), 0);

const metricsFor = (
  graph: GuideGraph,
  path: RawPath,
  rideSteps: ReadonlyArray<InterchangeableRideStep>,
  policy: GuidePolicy,
): GuideMetrics => {
  const servicePenalty = servicePenaltyMeters(graph, policy, path.legs);
  const intermediateStopCount = path.legs.reduce(
    (sum, leg) => sum + (leg.alightSequence - leg.boardSequence - 1),
    0,
  );
  const directionAmbiguityCount = rideSteps.reduce(
    (sum, step) =>
      sum +
      step.lineOptions.filter(
        (option) =>
          option.directionLabelAuthority === "Ambiguous" ||
          option.directionLabelAuthority === "Fallback",
      ).length,
    0,
  );
  const routeComplexity = rideSteps.reduce((sum, step) => sum + step.lineOptions.length, 0);
  const transferHubPenalty = transferHubPenaltyForPath(graph, path);
  const variantLinePenalty = rideSteps.reduce(
    (sum, step) =>
      sum + step.lineOptions.filter((option) => /[A-Za-z]$/.test(option.passengerLineName)).length,
    0,
  );
  const journeyDistance = journeyDistanceMeters(path);
  const straightLineWalkDistance = straightLineWalkDistanceMeters(path);
  return {
    transferCount: Math.max(0, rideSteps.length - 1),
    boardingCount: rideSteps.length,
    intermediateStopCount,
    ...(journeyDistance === undefined ? {} : { journeyDistanceMeters: journeyDistance }),
    ...(straightLineWalkDistance === 0
      ? {}
      : { straightLineWalkDistanceMeters: straightLineWalkDistance }),
    ...(path.originDistance === undefined
      ? {}
      : { originCandidateDistanceMeters: path.originDistance }),
    ...(path.destinationDistance === undefined
      ? {}
      : { destinationCandidateDistanceMeters: path.destinationDistance }),
    ...(path.endpointPenalty === undefined || path.endpointPenalty === 0
      ? {}
      : { endpointPenaltyMeters: path.endpointPenalty }),
    ...(servicePenalty === 0 ? {} : { servicePenaltyMeters: servicePenalty }),
    directionAmbiguityCount,
    routeComplexity,
    transferHubPenalty,
    variantLinePenalty,
  };
};

/** Reject a pattern that passes the boarding or destination complex before the stated alighting. */
const loopsBackPastRideBoundary = (graph: GuideGraph, leg: RawRideLeg): boolean => {
  const boardPlaceId = placeIdForStop(graph, leg.boardStopId);
  const alightPlaceId = placeIdForStop(graph, leg.alightStopId);
  return intermediateStopIdsForLeg(leg).some((stopId) => {
    const placeId = placeIdForStop(graph, stopId);
    return placeId !== undefined && (placeId === boardPlaceId || placeId === alightPlaceId);
  });
};

const transferEdgeKey = (edge: TransferEdge | undefined) =>
  edge === undefined
    ? ""
    : `${edge.fromStopId}>${edge.toStopId}:${edge.evidence._tag}${
        edge.evidence._tag === "StraightLineWalk" ? `:${edge.evidence.distanceMeters}` : ""
      }`;

const walkingPathKey = (path: RawPath) =>
  [path.originWalk, ...path.transferEdges, path.destinationWalk]
    .filter((edge): edge is TransferEdge => edge !== undefined && isStraightLineWalk(edge))
    .map(transferEdgeKey)
    .join("|");

const stablePathId = (path: RawPath): string => {
  const legKey = path.legs
    .map(
      (leg) =>
        `${leg.pattern.routeId}@${leg.boardStopId}->${leg.alightStopId}:${leg.pattern.patternId}`,
    )
    .join("|");
  return `guide:${path.originPlaceId}>${path.destinationPlaceId}:${walkingPathKey(path)}:${legKey}`;
};

const riddenStopCount = (path: RawPath): number =>
  path.legs.reduce((total, leg) => total + leg.alightSequence - leg.boardSequence, 0);

/**
 * Paths are immutable once built, so their cost is memoized per policy; found-path
 * retention compares a candidate against every retained path.
 */
const pathCostCache = new WeakMap<GuidePolicy, WeakMap<RawPath, number>>();

/** Generalized cost of a concrete path, matching `guideCost` for its passenger projection. */
const pathCost = (graph: GuideGraph, path: RawPath, policy: GuidePolicy): number => {
  let costs = pathCostCache.get(policy);
  if (costs === undefined) {
    costs = new WeakMap();
    pathCostCache.set(policy, costs);
  }
  const cached = costs.get(path);
  if (cached !== undefined) return cached;
  const cost = uncachedPathCost(graph, path, policy);
  costs.set(path, cost);
  return cost;
};

const uncachedPathCost = (graph: GuideGraph, path: RawPath, policy: GuidePolicy): number => {
  const walk = straightLineWalkDistanceMeters(path);
  const journey = journeyDistanceMeters(path);
  const ride =
    journey === undefined
      ? riddenStopCount(path) * policy.unknownRideMetersPerStop
      : journey - walk;
  return (
    ride +
    Math.max(0, path.legs.length - 1) * policy.transferPenaltyMeters +
    walk * policy.walkWeight +
    ((path.originDistance ?? 0) + (path.destinationDistance ?? 0)) * policy.accessWalkWeight +
    transferHubPenaltyForPath(graph, path) * policy.transferHubPenaltyMetersPerUnit +
    (path.endpointPenalty ?? 0) +
    servicePenaltyMeters(graph, policy, path.legs)
  );
};

/** Pick the best concrete path when several paths form one passenger action. */
const compareEquivalentPaths = (
  graph: GuideGraph,
  left: RawPath,
  right: RawPath,
  policy: GuidePolicy,
): number =>
  pathCost(graph, left, policy) - pathCost(graph, right, policy) ||
  straightLineWalkDistanceMeters(left) - straightLineWalkDistanceMeters(right) ||
  riddenStopCount(left) - riddenStopCount(right) ||
  stablePathId(left).localeCompare(stablePathId(right));

const groupingKeyForLeg = (
  leg: RawRideLeg,
  next: RawRideLeg | undefined,
  graph: GuideGraph,
): string => {
  const boardPlace = placeIdForStop(graph, leg.boardStopId) ?? leg.boardStopId;
  const alightPlace = placeIdForStop(graph, leg.alightStopId) ?? leg.alightStopId;
  const nextBoard =
    next === undefined
      ? "FINISH"
      : `${placeIdForStop(graph, next.boardStopId) ?? next.boardStopId}|${next.pattern.passengerLineName
          .trim()
          .toLocaleLowerCase("en")}`;
  // Boarding member must match; alighting is place-level so sibling platforms
  // (e.g. 9/9A at Grogol Reformasi) can form one interchangeable step. Routes
  // may have different intermediate stops and therefore different spans while
  // still asking the passenger to perform exactly the same action.
  return `${leg.boardStopId}|${boardPlace}|${alightPlace}|${nextBoard}`;
};

/**
 * Group interchangeable line options when board member, alight place, and next
 * action match. Intermediate stops and route spans may differ per option.
 */
export const groupInterchangeablePaths = (
  graph: GuideGraph,
  paths: ReadonlyArray<RawPath>,
  policy: GuidePolicy = defaultGuidePolicy,
): ReadonlyArray<GuideAlternative> => {
  const bySignature = new Map<string, Array<RawPath>>();
  for (const path of paths) {
    const signature = [
      walkingPathKey(path),
      ...path.legs.map((leg, index) => groupingKeyForLeg(leg, path.legs[index + 1], graph)),
    ].join("::");
    const bucket = bySignature.get(signature) ?? [];
    bucket.push(path);
    bySignature.set(signature, bucket);
  }

  const alternatives: Array<GuideAlternative> = [];
  for (const group of bySignature.values()) {
    const rankedGroup = [...group].sort((left, right) =>
      compareEquivalentPaths(graph, left, right, policy),
    );
    const representative = rankedGroup[0];
    if (representative === undefined) continue;

    const rideSteps: Array<InterchangeableRideStep> = [];
    const transfers: Array<TransferInstruction> = [];

    for (let legIndex = 0; legIndex < representative.legs.length; legIndex += 1) {
      const optionsByPassengerLine = new Map<string, LineOption>();
      for (const path of rankedGroup) {
        const leg = path.legs[legIndex];
        if (leg === undefined) continue;
        const option = toLineOption(graph, leg);
        const passengerLineKey = option.passengerLineName.trim().toLocaleLowerCase("en");
        const existing = optionsByPassengerLine.get(passengerLineKey);
        if (
          existing === undefined ||
          (existing.directionLabelAuthority !== "Authoritative" &&
            option.directionLabelAuthority === "Authoritative")
        ) {
          optionsByPassengerLine.set(passengerLineKey, option);
        }
      }
      const lineOptions = [...optionsByPassengerLine.values()].sort(
        (left, right) =>
          compareLineNames(left.passengerLineName, right.passengerLineName) ||
          left.routeId.localeCompare(right.routeId),
      );
      const board = placeRef(graph, representative.legs[legIndex]!.boardStopId);
      const alight = placeRef(graph, representative.legs[legIndex]!.alightStopId);
      if (board === undefined || alight === undefined || lineOptions.length === 0) continue;
      rideSteps.push({ lineOptions, boarding: board, alighting: alight });

      if (legIndex < representative.legs.length - 1) {
        const edge =
          representative.transferEdges[legIndex] ??
          ({
            fromStopId: representative.legs[legIndex]!.alightStopId,
            toStopId: representative.legs[legIndex + 1]!.boardStopId,
            evidence: { _tag: "SameStop" as const },
          } satisfies TransferEdge);
        const nextLeg = representative.legs[legIndex + 1]!;
        const leave = placeRef(graph, representative.legs[legIndex]!.alightStopId);
        const boardNext = placeRef(graph, nextLeg.boardStopId);
        if (leave === undefined || boardNext === undefined) continue;
        const nextNames = [
          ...new Set(
            rankedGroup
              .map((path) => path.legs[legIndex + 1]?.pattern.passengerLineName)
              .filter((name): name is string => name !== undefined),
          ),
        ].sort(compareLineNames);
        const nextDirections = [
          ...new Set(
            rankedGroup
              .map((path) => path.legs[legIndex + 1])
              .filter((leg): leg is RawRideLeg => leg !== undefined)
              .map((leg) => directionLabelForBoarding(leg.pattern, leg.boardSequence)),
          ),
        ];
        transfers.push({
          leavePlace: leave,
          boardNextPlace: boardNext,
          nextPassengerLineNames: nextNames as TransferInstruction["nextPassengerLineNames"],
          ...(nextDirections.length === 1 ? { nextDirectionLabel: nextDirections[0] } : {}),
          platformDetailKnown: boardNext.member?.platformCode !== undefined,
          evidence: transferEvidence(edge),
        });
      }
    }

    if (rideSteps.length === 0) continue;
    const origin = placeRef(
      graph,
      representative.originWalk?.fromStopId ?? representative.legs[0]!.boardStopId,
    );
    const destination = placeRef(
      graph,
      representative.destinationWalk?.toStopId ??
        representative.legs[representative.legs.length - 1]!.alightStopId,
    );
    if (origin === undefined || destination === undefined) continue;
    const originWalk = straightLineWalkFor(graph, representative.originWalk);
    const destinationWalk = straightLineWalkFor(graph, representative.destinationWalk);

    const idSeed = [
      representative.originPlaceId,
      representative.destinationPlaceId,
      ...rideSteps.map((step) =>
        [
          step.boarding.member?.stopId ?? step.boarding.transitPlaceId,
          step.alighting.member?.stopId ?? step.alighting.transitPlaceId,
          ...step.lineOptions.map((option) => option.routeId),
        ].join("+"),
      ),
    ].join(">");

    alternatives.push({
      id: `guide:${idSeed}` as typeof GuideAlternativeId.Type,
      origin,
      destination,
      rideSteps,
      transfers,
      ...(originWalk === undefined ? {} : { originWalk }),
      ...(destinationWalk === undefined ? {} : { destinationWalk }),
      metrics: metricsFor(graph, representative, rideSteps, policy),
    });
  }

  return alternatives.sort((left, right) => compareAlternatives(left, right, policy));
};

/**
 * A ride and the places it newly visits. `addedPlaceIds` keeps growing as the
 * scan continues, so only its first `addedPlaceCount` entries belong to this
 * ride; read them before resuming the generator.
 */
interface RideExpansion {
  readonly ride: RawRideLeg;
  readonly addedPlaceIds: ReadonlyArray<string>;
  readonly addedPlaceCount: number;
}

const visitedAfter = (state: SearchState, expansion: RideExpansion): ReadonlyArray<string> => {
  if (expansion.addedPlaceCount === 0) return state.visitedPlaceIds;
  const visited = state.visitedPlaceIds.slice();
  for (let index = 0; index < expansion.addedPlaceCount; index += 1)
    visited.push(expansion.addedPlaceIds[index]!);
  return visited;
};

/** Whether riding a pattern between two sequences can still produce a showable path. */
type RideBound = (pattern: GuidePattern, boardSequence: number, alightSequence: number) => boolean;

/**
 * Rides from a stop that keep the passenger path simple. Revisiting a
 * non-adjacent transit place is a cycle; with non-negative boarding and walking
 * burden it can never improve a time-independent guide. The check walks each
 * pattern once, so a cycle at one stop also rules out every later alighting.
 */
function* expandRidesFromStop(
  graph: GuideGraph,
  policy: GuidePolicy,
  state: SearchState,
  transfer: TransferEdge | undefined,
  excludeRouteIds: ReadonlySet<string>,
  allowedRouteIds: ReadonlySet<string>,
  alightTargets: ReadonlySet<string>,
  withinBound: RideBound | undefined,
): Generator<RideExpansion> {
  const stopId = transfer?.toStopId ?? state.stopId;
  if (!stopAllowed(graph, policy, stopId)) return;
  const seen = visitedSetFor(state.visitedPlaceIds);
  const previousPlaceId = state.visitedPlaceIds.at(-1);
  const transferPlaceId = transfer === undefined ? undefined : placeIdForStop(graph, stopId);
  const startAdded =
    transferPlaceId !== undefined && transferPlaceId !== previousPlaceId ? [transferPlaceId] : [];
  if (transferPlaceId !== undefined && startAdded.length > 0 && seen.has(transferPlaceId)) return;
  const startLast = startAdded[0] ?? previousPlaceId;

  const occurrences = graph.boardingOccurrencesByStopId.get(stopId) ?? [];
  for (const { pattern, sequence: boardSequence } of occurrences) {
    if (excludeRouteIds.has(pattern.routeId) || !allowedRouteIds.has(pattern.routeId)) continue;
    if (!lineAllowed(graph, policy, pattern)) continue;
    // A static guide cannot tell the passenger to wait for the second visit
    // of an indistinguishable stop on a circuit. The first occurrence is the
    // only defensible boarding position without timetable/trip-instance data.
    if (firstSequenceOf(pattern, stopId) !== boardSequence) continue;
    const placeIds = patternPlaceIds(graph, pattern);
    const added = [...startAdded];
    const addedSet = new Set(added);
    let last = startLast;
    for (let sequence = boardSequence; sequence < pattern.stopIds.length; sequence += 1) {
      const placeId = placeIds[sequence];
      if (placeId !== undefined && placeId !== last) {
        if (seen.has(placeId) || addedSet.has(placeId)) break;
        added.push(placeId);
        addedSet.add(placeId);
        last = placeId;
      }
      if (sequence === boardSequence) continue;
      if (withinBound !== undefined && !withinBound(pattern, boardSequence, sequence)) break;
      if (!canAlight(pattern, sequence)) continue;
      const alightStopId = pattern.stopIds[sequence]!;
      if (!alightTargets.has(alightStopId) || !stopAllowed(graph, policy, alightStopId)) continue;
      yield {
        ride: {
          pattern,
          boardStopId: stopId,
          boardSequence,
          alightStopId,
          alightSequence: sequence,
        },
        addedPlaceIds: added,
        addedPlaceCount: added.length,
      };
    }
  }
}

/** Per stop, the stops with a straight-line walk edge into it. */
const straightLineWalkSourcesCache = new WeakMap<
  GuideGraph,
  ReadonlyMap<string, ReadonlyArray<string>>
>();
const straightLineWalkSourcesByStopId = (graph: GuideGraph) => {
  let byStop = straightLineWalkSourcesCache.get(graph);
  if (byStop === undefined) {
    const sources = new Map<string, Array<string>>();
    for (const [fromStopId, edges] of graph.transferEdgesFrom) {
      for (const edge of edges) {
        if (!isStraightLineWalk(edge)) continue;
        let into = sources.get(edge.toStopId);
        if (into === undefined) sources.set(edge.toStopId, (into = []));
        into.push(fromStopId);
      }
    }
    byStop = sources;
    straightLineWalkSourcesCache.set(graph, byStop);
  }
  return byStop;
};

/** Per route, the stops from which one transfer edge reaches a stop that boards it. */
const transferInStopIdsCache = new WeakMap<
  GuideGraph,
  ReadonlyMap<string, ReadonlyArray<string>>
>();
const transferInStopIdsByRouteId = (graph: GuideGraph) => {
  let byRoute = transferInStopIdsCache.get(graph);
  if (byRoute === undefined) {
    const sets = new Map<string, Set<string>>();
    for (const [fromStopId, edges] of graph.transferEdgesFrom) {
      for (const edge of edges) {
        for (const routeId of graph.boardableRouteIdsByStopId.get(edge.toStopId) ?? []) {
          let stops = sets.get(routeId);
          if (stops === undefined) sets.set(routeId, (stops = new Set()));
          stops.add(fromStopId);
        }
      }
    }
    byRoute = new Map([...sets].map(([routeId, stops]) => [routeId, [...stops]]));
    transferInStopIdsCache.set(graph, byRoute);
  }
  return byRoute;
};

const routeSearchBounds = (
  graph: GuideGraph,
  destinationStopIds: ReadonlySet<string>,
  maximumTransfers: number,
) => {
  // A path may finish with a straight-line walk into a destination stop, so
  // stops that walk in are final alighting points too. Without them such
  // paths were only found when a spare transfer happened to be allowed.
  const approachStopIds = new Set(destinationStopIds);
  const walksInto = straightLineWalkSourcesByStopId(graph);
  for (const stopId of destinationStopIds)
    for (const source of walksInto.get(stopId) ?? []) approachStopIds.add(source);

  const destinationRouteIds = new Set<string>();
  for (const stopId of approachStopIds) {
    for (const routeId of graph.alightableRouteIdsByStopId.get(stopId) ?? [])
      destinationRouteIds.add(routeId);
  }

  const allowedRoutesByTransfersRemaining: Array<ReadonlySet<string>> = [destinationRouteIds];
  for (let remaining = 1; remaining <= maximumTransfers; remaining += 1) {
    const routes = new Set(allowedRoutesByTransfersRemaining[remaining - 1]);
    for (const routeId of allowedRoutesByTransfersRemaining[remaining - 1] ?? []) {
      for (const predecessor of graph.predecessorRouteIdsByRouteId.get(routeId) ?? [])
        routes.add(predecessor);
    }
    allowedRoutesByTransfersRemaining.push(routes);
  }

  const transferInStops = transferInStopIdsByRouteId(graph);
  const alightTargetsByTransfersRemaining: Array<ReadonlySet<string>> = [approachStopIds];
  for (let remaining = 1; remaining <= maximumTransfers; remaining += 1) {
    const targets = new Set<string>(approachStopIds);
    for (const routeId of allowedRoutesByTransfersRemaining[remaining - 1]!) {
      for (const stopId of transferInStops.get(routeId) ?? []) targets.add(stopId);
    }
    alightTargetsByTransfersRemaining.push(targets);
  }

  return { allowedRoutesByTransfersRemaining, alightTargetsByTransfersRemaining };
};

const memberStopIdsForPlaces = (
  graph: GuideGraph,
  candidates: ReadonlyArray<TransitPlaceCandidate>,
  maximum: number,
): ReadonlyArray<{ stopId: StopId; placeId: string; distance?: number; penalty: number }> => {
  const sorted = [...candidates]
    .sort(
      (left, right) =>
        (left.geographicDistanceMeters ?? 0) - (right.geographicDistanceMeters ?? 0) ||
        left.transitPlaceId.localeCompare(right.transitPlaceId),
    )
    .slice(0, maximum);
  const members: Array<{ stopId: StopId; placeId: string; distance?: number; penalty: number }> =
    [];
  for (const candidate of sorted) {
    const place = graph.placesById.get(candidate.transitPlaceId);
    if (place === undefined) continue;
    for (const stopId of place.memberStopIds) {
      members.push({
        stopId,
        placeId: candidate.transitPlaceId,
        penalty: candidate.rankingPenaltyMeters ?? 0,
        ...(candidate.geographicDistanceMeters === undefined
          ? {}
          : { distance: candidate.geographicDistanceMeters }),
      });
    }
  }
  return members.sort(
    (left, right) =>
      (left.distance ?? 0) - (right.distance ?? 0) || left.stopId.localeCompare(right.stopId),
  );
};

const stateKey = (state: SearchState): string =>
  `${state.stopId}|${state.straightLineWalksUsed}|${state.boardedRouteIds.join(",")}`;

const stableLegSequence = (legs: ReadonlyArray<RawRideLeg>): string =>
  legs
    .map(
      (leg) =>
        `${leg.pattern.routeId}:${leg.pattern.patternId}@${leg.boardSequence}>${leg.alightSequence}`,
    )
    .join("|");

/** Generalized cost so far; states compared share a stop and route history. */
const stateCost = (state: SearchState, policy: GuidePolicy): number =>
  (state.riddenDistanceMeters ?? state.riddenStopCount * policy.unknownRideMetersPerStop) +
  nonRideStateCost(state, policy);

/** Cost so far other than riding and transfers. */
const nonRideStateCost = (state: SearchState, policy: GuidePolicy): number =>
  state.straightLineWalkDistanceMeters * policy.walkWeight +
  (state.originDistance ?? 0) * policy.accessWalkWeight +
  state.transferHubPenalty * policy.transferHubPenaltyMetersPerUnit +
  state.originPenalty +
  state.servicePenalty;

/** Compare passenger labels at the same stop with the same route history. */
const compareEquivalentStates = (
  left: SearchState,
  right: SearchState,
  policy: GuidePolicy,
): number =>
  stateCost(left, policy) - stateCost(right, policy) ||
  left.straightLineWalkDistanceMeters - right.straightLineWalkDistanceMeters ||
  left.riddenStopCount - right.riddenStopCount ||
  left.originPlaceId.localeCompare(right.originPlaceId) ||
  transferEdgeKey(left.originWalk).localeCompare(transferEdgeKey(right.originWalk)) ||
  stableLegSequence(left.legs).localeCompare(stableLegSequence(right.legs));

const routeSequenceKey = (path: RawPath): string =>
  path.legs.map((leg) => leg.pattern.routeId).join(">");

/** Place id per stop sequence of a pattern; patterns are immutable graph members. */
const patternPlaceIdsCache = new WeakMap<GuidePattern, ReadonlyArray<string | undefined>>();
const patternPlaceIds = (graph: GuideGraph, pattern: GuidePattern) => {
  let placeIds = patternPlaceIdsCache.get(pattern);
  if (placeIds === undefined) {
    placeIds = pattern.stopIds.map((stopId) => placeIdForStop(graph, stopId));
    patternPlaceIdsCache.set(pattern, placeIds);
  }
  return placeIds;
};

const firstSequenceCache = new WeakMap<GuidePattern, ReadonlyMap<string, number>>();
const firstSequenceOf = (pattern: GuidePattern, stopId: string): number | undefined => {
  let firstSequence = firstSequenceCache.get(pattern);
  if (firstSequence === undefined) {
    const sequences = new Map<string, number>();
    pattern.stopIds.forEach((id, sequence) => {
      if (!sequences.has(id)) sequences.set(id, sequence);
    });
    firstSequence = sequences;
    firstSequenceCache.set(pattern, firstSequence);
  }
  return firstSequence.get(stopId);
};

/** Visited sets are derived once per state; many rides extend the same state. */
const visitedSetCache = new WeakMap<ReadonlyArray<string>, ReadonlySet<string>>();
const visitedSetFor = (visited: ReadonlyArray<string>): ReadonlySet<string> => {
  let seen = visitedSetCache.get(visited);
  if (seen === undefined) {
    seen = new Set(visited);
    visitedSetCache.set(visited, seen);
  }
  return seen;
};

/**
 * Longest displacement a transfer edge can add without walking cost (same
 * station, published transfer). Lower bounds subtract it per remaining transfer.
 */
const freeTransferReachCache = new WeakMap<GuideGraph, number>();
const freeTransferReachMeters = (graph: GuideGraph): number => {
  let reach = freeTransferReachCache.get(graph);
  if (reach === undefined) {
    reach = 0;
    for (const edges of graph.transferEdgesFrom.values()) {
      for (const edge of edges) {
        if (isStraightLineWalk(edge)) continue;
        const from = graph.stopsById.get(edge.fromStopId);
        const to = graph.stopsById.get(edge.toStopId);
        const distance =
          from === undefined || to === undefined ? undefined : stopDistanceMeters(from, to);
        // Unplaced stops could be anywhere; give up on geographic bounds.
        reach = Math.max(reach, distance ?? Number.POSITIVE_INFINITY);
      }
    }
    freeTransferReachCache.set(graph, reach);
  }
  return reach;
};

export const searchGuidePaths = Effect.fn("RouteGuide.searchGuidePaths")(function* (
  graph: GuideGraph,
  query: RouteGuideQuery,
) {
  const policy = query.policy ?? defaultGuidePolicy;
  const originPlaceIds = new Set(query.origins.map((origin) => origin.transitPlaceId));
  const destinationPlaceIds = new Set(
    query.destinations.map((destination) => destination.transitPlaceId),
  );
  const samePlaceOnly =
    originPlaceIds.size > 0 &&
    destinationPlaceIds.size > 0 &&
    [...originPlaceIds].every((id) => destinationPlaceIds.has(id)) &&
    [...destinationPlaceIds].every((id) => originPlaceIds.has(id));
  if (samePlaceOnly) {
    return yield* Effect.succeed({
      _tag: "InvalidCandidateSet" as const,
      reason: "Origin and destination resolve to the same transit place; no ride is required",
      expandedStates: 0,
    } satisfies RouteGuideResult);
  }

  const originMembers = memberStopIdsForPlaces(graph, query.origins, query.maximumOriginCandidates);
  const destinationMembers = memberStopIdsForPlaces(
    graph,
    query.destinations,
    query.maximumDestinationCandidates,
  );
  if (originMembers.length === 0 || destinationMembers.length === 0) {
    return yield* Effect.succeed({
      _tag: "InvalidCandidateSet" as const,
      reason: "No known transit-place members for the supplied candidates",
      expandedStates: 0,
    } satisfies RouteGuideResult);
  }

  const destinationStopIds = new Set(destinationMembers.map((member) => member.stopId));
  const destinationPlaceByStop = new Map(
    destinationMembers.map((member) => [member.stopId, member]),
  );
  const destinationDistanceByPlace = new Map(
    destinationMembers
      .filter((member) => member.distance !== undefined)
      .map((member) => [member.placeId, member.distance as number]),
  );

  const { allowedRoutesByTransfersRemaining, alightTargetsByTransfersRemaining } =
    routeSearchBounds(graph, destinationStopIds, query.maximumTransfers);

  const minimumTransfers = query.minimumTransfers ?? 0;
  const maximumCost = query.maximumCost ?? Number.POSITIVE_INFINITY;
  const freeReach = freeTransferReachMeters(graph);
  const destinationStops = destinationMembers.map((member) => graph.stopsById.get(member.stopId));
  const remainingMetersByStop = new Map<string, number>();
  /** Straight-line metres still to cover to the nearest destination stop; ride and walks cost at least that. */
  const remainingMeters = (stopId: string): number => {
    let meters = remainingMetersByStop.get(stopId);
    if (meters === undefined) {
      const stop = graph.stopsById.get(stopId);
      meters = Number.POSITIVE_INFINITY;
      for (const destination of destinationStops) {
        const distance =
          stop === undefined || destination === undefined
            ? undefined
            : stopDistanceMeters(stop, destination);
        meters = Math.min(meters, distance ?? 0);
      }
      remainingMetersByStop.set(stopId, Number.isFinite(meters) ? meters : 0);
      meters = remainingMetersByStop.get(stopId)!;
    }
    return meters;
  };
  /**
   * Admissible lower bound on the cost of any path completing a state:
   * cost so far, transfers the path must still make, and the remaining
   * geographic distance (ride distances are sums of stop-to-stop straight
   * lines). Along one pattern it never decreases (triangle inequality), so a
   * ride scan can stop at the first stop that exceeds the cut.
   */
  const lowerBoundFor = (
    stopId: string,
    transfersUsed: number,
    riddenDistanceMeters: number | undefined,
    riddenStopCount: number,
    nonRideCost: number,
  ): number => {
    const remainingTransfers = query.maximumTransfers - transfersUsed;
    const remainingGeographic = Math.max(
      0,
      remainingMeters(stopId) - (remainingTransfers === 0 ? 0 : freeReach * remainingTransfers),
    );
    const knownRide =
      riddenDistanceMeters === undefined
        ? Number.POSITIVE_INFINITY
        : riddenDistanceMeters + remainingGeographic;
    // A later leg of unknown length switches the whole path to stop-count riding.
    const ride = Math.min(knownRide, riddenStopCount * policy.unknownRideMetersPerStop);
    return (
      ride + nonRideCost + Math.max(transfersUsed, minimumTransfers) * policy.transferPenaltyMeters
    );
  };
  const lowerBoundCost = (state: SearchState): number =>
    lowerBoundFor(
      state.stopId,
      state.transfersUsed,
      state.riddenDistanceMeters,
      state.riddenStopCount,
      nonRideStateCost(state, policy),
    );
  /** Bound check for rides boarded from `state` (optionally after `transfer`). */
  const rideBoundFor = (
    state: SearchState,
    transfer: TransferEdge | undefined,
  ): RideBound | undefined => {
    if (!Number.isFinite(maximumCost)) return undefined;
    const transferring = state.legs.length > 0;
    const transfersUsed = transferring ? state.transfersUsed + 1 : 0;
    const nonRideCost =
      nonRideStateCost(state, policy) +
      (transfer !== undefined && isStraightLineWalk(transfer)
        ? transfer.evidence.distanceMeters * policy.walkWeight
        : 0) +
      (transferring
        ? transferHubPenaltyForStop(graph, state.stopId) * policy.transferHubPenaltyMetersPerUnit
        : 0);
    return (pattern, boardSequence, alightSequence) => {
      const distance = rideDistanceBetween(pattern, boardSequence, alightSequence);
      return (
        lowerBoundFor(
          pattern.stopIds[alightSequence]!,
          transfersUsed,
          state.riddenDistanceMeters === undefined || distance === undefined
            ? undefined
            : state.riddenDistanceMeters + distance,
          state.riddenStopCount + alightSequence - boardSequence,
          nonRideCost,
        ) <= maximumCost
      );
    };
  };

  // Cheapest-first: when the budget runs out, the least promising states are
  // the ones left unexplored, and found paths arrive roughly in cost order.
  // Two caps: pending states (memory; each holds copied legs and history, and
  // unbounded queues once exhausted the Worker heap) and generated states
  // (work). A full queue gives up its least promising state for a better one
  // rather than refusing it; after the work cap the queue only drains.
  const queue = makeMinMaxHeap<SearchState>();
  const queueCapacity = query.maximumExpandedStates;
  const generationBudget = Math.floor(query.maximumExpandedStates * policy.searchWorkRatio);
  let generatedStates = 0;
  let expandedStates = 0;
  let budgetExceeded = false;
  const bestAt = new Map<string, SearchState>();
  const foundPaths = new Map<string, RawPath>();
  const maximumFoundPaths = Math.max(256, query.maximumAlternatives * 64);

  /**
   * Cheap pre-check on plain numbers, so rides that could never be queued are
   * rejected before their state (copied legs, visits, history) is built.
   */
  const admits = (key: string, cost: number, bound: number): boolean => {
    if (bound > maximumCost || !queueHasRoomFor(bound)) return false;
    const current = bestAt.get(key);
    return current === undefined || stateCost(current, policy) >= cost;
  };

  /** Whether a state with `bound` would be kept; a full queue keeps only better ones. */
  function queueHasRoomFor(bound: number): boolean {
    if (queue.size < queueCapacity || bound < queue.peekMax()!.priority) return true;
    budgetExceeded = true;
    return false;
  }

  const enqueue = (candidate: SearchState, key: string = stateKey(candidate)): void => {
    const current = bestAt.get(key);
    if (current !== undefined && compareEquivalentStates(current, candidate, policy) <= 0) return;
    const bound = lowerBoundCost(candidate);
    if (bound > maximumCost || !queueHasRoomFor(bound)) return;
    if (generatedStates >= generationBudget) {
      budgetExceeded = true;
      return;
    }
    if (queue.size >= queueCapacity) {
      budgetExceeded = true;
      const evicted = queue.popMax()!.value;
      const evictedKey = stateKey(evicted);
      if (bestAt.get(evictedKey) === evicted) {
        bestAt.delete(evictedKey);
        // A dropped state that already arrived still yields its path.
        recordArrivals(evicted);
      }
    }
    bestAt.set(key, candidate);
    queue.push(candidate, bound);
    generatedStates += 1;
  };

  const retainFoundPath = (candidate: RawPath): void => {
    if (candidate.legs.length - 1 < minimumTransfers) return;
    if (pathCost(graph, candidate, policy) > maximumCost) return;
    const key = routeSequenceKey(candidate);
    const current = foundPaths.get(key);
    if (current !== undefined) {
      if (compareEquivalentPaths(graph, candidate, current, policy) < 0)
        foundPaths.set(key, candidate);
      return;
    }
    if (foundPaths.size < maximumFoundPaths) {
      foundPaths.set(key, candidate);
      return;
    }
    let worst: { key: string; path: RawPath } | undefined;
    for (const [retainedKey, path] of foundPaths) {
      if (worst === undefined || compareEquivalentPaths(graph, path, worst.path, policy) > 0) {
        worst = { key: retainedKey, path };
      }
    }
    if (worst !== undefined && compareEquivalentPaths(graph, candidate, worst.path, policy) < 0) {
      foundPaths.delete(worst.key);
      foundPaths.set(key, candidate);
    }
  };

  /** Record the paths `state` completes (at or walking into a destination); true if any. */
  const recordArrivals = (state: SearchState): boolean => {
    if (state.legs.length === 0) return false;
    let reachedDestination = false;
    const destination = destinationPlaceByStop.get(state.stopId);
    if (destination !== undefined) {
      retainFoundPath({
        originPlaceId: state.originPlaceId,
        destinationPlaceId: destination.placeId,
        ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
        ...(destinationDistanceByPlace.has(destination.placeId)
          ? { destinationDistance: destinationDistanceByPlace.get(destination.placeId) }
          : {}),
        endpointPenalty: state.originPenalty + destination.penalty,
        ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
        legs: state.legs,
        transferEdges: state.transferEdges,
      });
      reachedDestination = true;
    }

    for (const edge of graph.transferEdgesFrom.get(state.stopId) ?? []) {
      if (!isStraightLineWalk(edge)) continue;
      const walkedDestination = destinationPlaceByStop.get(edge.toStopId);
      if (walkedDestination === undefined) continue;
      const walkedPlaceId = placeIdForStop(graph, edge.toStopId);
      if (walkedPlaceId !== undefined && state.visitedPlaceIds.includes(walkedPlaceId)) continue;
      retainFoundPath({
        originPlaceId: state.originPlaceId,
        destinationPlaceId: walkedDestination.placeId,
        ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
        ...(destinationDistanceByPlace.has(walkedDestination.placeId)
          ? { destinationDistance: destinationDistanceByPlace.get(walkedDestination.placeId) }
          : {}),
        endpointPenalty: state.originPenalty + walkedDestination.penalty,
        ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
        destinationWalk: edge,
        legs: state.legs,
        transferEdges: state.transferEdges,
      });
      reachedDestination = true;
    }
    return reachedDestination;
  };

  for (const origin of originMembers) {
    const originPlaceId = placeIdForStop(graph, origin.stopId) ?? origin.placeId;
    enqueue({
      stopId: origin.stopId,
      originPlaceId: origin.placeId,
      ...(origin.distance === undefined ? {} : { originDistance: origin.distance }),
      originPenalty: origin.penalty,
      transfersUsed: 0,
      straightLineWalksUsed: 0,
      legs: [],
      transferEdges: [],
      boardedRouteIds: [],
      visitedPlaceIds: [originPlaceId],
      riddenStopCount: 0,
      riddenDistanceMeters: 0,
      straightLineWalkDistanceMeters: 0,
      transferHubPenalty: 0,
      servicePenalty: 0,
    });
    for (const edge of graph.transferEdgesFrom.get(origin.stopId) ?? []) {
      if (!isStraightLineWalk(edge)) continue;
      const walkedPlaceId = placeIdForStop(graph, edge.toStopId);
      enqueue({
        stopId: edge.toStopId,
        originPlaceId: origin.placeId,
        ...(origin.distance === undefined ? {} : { originDistance: origin.distance }),
        originPenalty: origin.penalty,
        originWalk: edge,
        transfersUsed: 0,
        straightLineWalksUsed: 0,
        legs: [],
        transferEdges: [],
        boardedRouteIds: [],
        visitedPlaceIds:
          walkedPlaceId === undefined || walkedPlaceId === originPlaceId
            ? [originPlaceId]
            : [originPlaceId, walkedPlaceId],
        riddenStopCount: 0,
        riddenDistanceMeters: 0,
        straightLineWalkDistanceMeters: edge.evidence.distanceMeters,
        transferHubPenalty: 0,
        servicePenalty: 0,
      });
    }
  }

  while (queue.size > 0) {
    const state = queue.popMin()!.value;
    if (bestAt.get(stateKey(state)) !== state) continue;
    expandedStates += 1;

    // Once the passenger is at the destination (or its disclosed connector),
    // boarding another bus is strictly worse and creates detour itineraries.
    if (recordArrivals(state)) continue;

    if (state.legs.length >= query.maximumTransfers + 1) continue;
    if (generatedStates >= generationBudget) {
      budgetExceeded = true;
      continue;
    }

    if (state.legs.length === 0) {
      const allowedRoutes = allowedRoutesByTransfersRemaining[query.maximumTransfers]!;
      const targets = alightTargetsByTransfersRemaining[query.maximumTransfers]!;
      const nonRideCost = nonRideStateCost(state, policy);
      for (const expansion of expandRidesFromStop(
        graph,
        policy,
        state,
        undefined,
        new Set(),
        allowedRoutes,
        targets,
        rideBoundFor(state, undefined),
      )) {
        const { ride } = expansion;
        const riddenDistanceMeters = rideDistanceMeters(ride);
        const riddenStopCount = ride.alightSequence - ride.boardSequence;
        const servicePenalty = ridePenaltyMeters(graph, policy, ride);
        const key = `${ride.alightStopId}|0|${ride.pattern.routeId}`;
        const nextNonRideCost = nonRideCost + servicePenalty;
        if (
          !admits(
            key,
            (riddenDistanceMeters ?? riddenStopCount * policy.unknownRideMetersPerStop) +
              nextNonRideCost,
            lowerBoundFor(
              ride.alightStopId,
              0,
              riddenDistanceMeters,
              riddenStopCount,
              nextNonRideCost,
            ),
          )
        )
          continue;
        enqueue(
          {
            stopId: ride.alightStopId,
            originPlaceId: state.originPlaceId,
            ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
            originPenalty: state.originPenalty,
            ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
            transfersUsed: 0,
            straightLineWalksUsed: 0,
            legs: [ride],
            transferEdges: [],
            boardedRouteIds: [ride.pattern.routeId],
            visitedPlaceIds: visitedAfter(state, expansion),
            riddenStopCount,
            riddenDistanceMeters,
            straightLineWalkDistanceMeters: state.straightLineWalkDistanceMeters,
            transferHubPenalty: state.transferHubPenalty,
            servicePenalty: state.servicePenalty + servicePenalty,
          },
          key,
        );
      }
      continue;
    }

    if (state.transfersUsed >= query.maximumTransfers) continue;

    const remainingTransfers = query.maximumTransfers - state.transfersUsed - 1;
    const nextTargets = alightTargetsByTransfersRemaining[remainingTransfers]!;
    const allowedRoutes = allowedRoutesByTransfersRemaining[remainingTransfers]!;
    const excludeRoutes = new Set(state.boardedRouteIds);
    const boardedLineNames = new Set(
      state.legs.map((leg) => leg.pattern.passengerLineName.trim().toLocaleLowerCase("en")),
    );
    const edges = graph.transferEdgesFrom.get(state.stopId) ?? [];
    const routesPrefix = `${state.boardedRouteIds.join(",")},`;
    const hubPenalty = transferHubPenaltyForStop(graph, state.stopId);
    const baseNonRideCost =
      nonRideStateCost(state, policy) + hubPenalty * policy.transferHubPenaltyMetersPerUnit;

    for (const edge of edges) {
      if (isStraightLineWalk(edge) && state.straightLineWalksUsed >= policy.maximumTransferWalks)
        continue;
      const transferWalkDistance = isStraightLineWalk(edge) ? edge.evidence.distanceMeters : 0;
      const walksUsed = state.straightLineWalksUsed + (isStraightLineWalk(edge) ? 1 : 0);
      const edgeNonRideCost = baseNonRideCost + transferWalkDistance * policy.walkWeight;
      for (const expansion of expandRidesFromStop(
        graph,
        policy,
        state,
        edge,
        excludeRoutes,
        allowedRoutes,
        nextTargets,
        rideBoundFor(state, edge),
      )) {
        const { ride } = expansion;
        if (boardedLineNames.has(ride.pattern.passengerLineName.trim().toLocaleLowerCase("en")))
          continue;
        const rideDistance = rideDistanceMeters(ride);
        const riddenDistanceMeters =
          state.riddenDistanceMeters === undefined || rideDistance === undefined
            ? undefined
            : state.riddenDistanceMeters + rideDistance;
        const riddenStopCount = state.riddenStopCount + ride.alightSequence - ride.boardSequence;
        const servicePenalty = ridePenaltyMeters(graph, policy, ride);
        const nextNonRideCost = edgeNonRideCost + servicePenalty;
        const key = `${ride.alightStopId}|${walksUsed}|${routesPrefix}${ride.pattern.routeId}`;
        if (
          !admits(
            key,
            (riddenDistanceMeters ?? riddenStopCount * policy.unknownRideMetersPerStop) +
              nextNonRideCost,
            lowerBoundFor(
              ride.alightStopId,
              state.transfersUsed + 1,
              riddenDistanceMeters,
              riddenStopCount,
              nextNonRideCost,
            ),
          )
        )
          continue;
        enqueue(
          {
            stopId: ride.alightStopId,
            originPlaceId: state.originPlaceId,
            ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
            originPenalty: state.originPenalty,
            ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
            transfersUsed: state.transfersUsed + 1,
            straightLineWalksUsed: walksUsed,
            legs: [...state.legs, ride],
            transferEdges: [...state.transferEdges, edge],
            boardedRouteIds: [...state.boardedRouteIds, ride.pattern.routeId],
            visitedPlaceIds: visitedAfter(state, expansion),
            riddenStopCount,
            riddenDistanceMeters,
            straightLineWalkDistanceMeters:
              state.straightLineWalkDistanceMeters + transferWalkDistance,
            transferHubPenalty: state.transferHubPenalty + hubPenalty,
            servicePenalty: state.servicePenalty + servicePenalty,
          },
          key,
        );
      }
    }
  }

  if (foundPaths.size === 0) {
    if (budgetExceeded)
      return yield* Effect.fail(
        new GuideSearchExceeded({
          reason: "Search budget exhausted before an actionable guide could be established",
          expandedStates,
        }),
      );
    return yield* Effect.succeed({
      _tag: "NoTopologicalRoute" as const,
      originPlaceIds: query.origins.map((candidate) => candidate.transitPlaceId),
      destinationPlaceIds: query.destinations.map((candidate) => candidate.transitPlaceId),
      reason: "No topological bus guide within transfer and expansion caps",
      expandedStates,
    } satisfies RouteGuideResult);
  }

  const rideablePaths = [...foundPaths.values()].filter(
    (path) =>
      path.legs.every((leg) => !loopsBackPastRideBoundary(graph, leg)) &&
      path.legs.every((leg) => leg.pattern.direction.authority !== "Ambiguous"),
  );
  const actionable = groupInterchangeablePaths(graph, rideablePaths, policy);
  const alternatives = selectPassengerAlternatives(actionable, query.maximumAlternatives, policy);

  if (alternatives.length === 0) {
    if (budgetExceeded)
      return yield* Effect.fail(
        new GuideSearchExceeded({
          reason: "Search budget exhausted before an actionable guide could be established",
          expandedStates,
        }),
      );
    return yield* Effect.succeed({
      _tag: "NoTopologicalRoute" as const,
      originPlaceIds: query.origins.map((candidate) => candidate.transitPlaceId),
      destinationPlaceIds: query.destinations.map((candidate) => candidate.transitPlaceId),
      reason: "Guide paths lacked actionable steps or a defensible direction label",
      expandedStates,
    } satisfies RouteGuideResult);
  }

  return yield* Effect.succeed({
    _tag: "GuidesFound" as const,
    alternatives,
    expandedStates,
  } satisfies RouteGuideResult);
});
