import { Effect } from "effect";

import type { StopId } from "../domain/transit/ids.js";
import type { TransitPlaceId } from "../discovery/transit/ids.js";
import {
  canAlight,
  type GuideGraph,
  type GuidePattern,
  placeIdForStop,
  type TransferEdge,
} from "./graph.js";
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
  readonly originWalk?: TransferEdge;
  readonly destinationWalk?: TransferEdge;
  readonly legs: ReadonlyArray<RawRideLeg>;
  readonly transferEdges: ReadonlyArray<TransferEdge>;
}

interface SearchState {
  readonly stopId: StopId;
  readonly originPlaceId: string;
  readonly originDistance?: number;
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
  directionLabel: leg.pattern.direction.label,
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

const rideDistanceMeters = (leg: RawRideLeg): number | undefined => {
  const boardDistance = leg.pattern.cumulativeDistanceMeters[leg.boardSequence];
  const alightDistance = leg.pattern.cumulativeDistanceMeters[leg.alightSequence];
  const boardUnknown = leg.pattern.cumulativeUnknownDistanceCount[leg.boardSequence];
  const alightUnknown = leg.pattern.cumulativeUnknownDistanceCount[leg.alightSequence];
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
): GuideMetrics => {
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

/** Pick the best concrete path when several paths form one passenger action. */
const compareEquivalentPaths = (graph: GuideGraph, left: RawPath, right: RawPath): number =>
  straightLineWalkDistanceMeters(left) - straightLineWalkDistanceMeters(right) ||
  (left.originDistance ?? 0) +
    (left.destinationDistance ?? 0) -
    ((right.originDistance ?? 0) + (right.destinationDistance ?? 0)) ||
  transferHubPenaltyForPath(graph, left) - transferHubPenaltyForPath(graph, right) ||
  (journeyDistanceMeters(left) ?? Number.MAX_SAFE_INTEGER) -
    (journeyDistanceMeters(right) ?? Number.MAX_SAFE_INTEGER) ||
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
      compareEquivalentPaths(graph, left, right),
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
              .map((path) => path.legs[legIndex + 1]?.pattern.direction.label)
              .filter((label): label is string => label !== undefined),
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
      metrics: metricsFor(graph, representative, rideSteps),
    });
  }

  return alternatives.sort(compareAlternatives);
};

function* expandRidesFromStop(
  graph: GuideGraph,
  stopId: StopId,
  excludeRouteIds: ReadonlySet<string>,
  allowedRouteIds: ReadonlySet<string>,
  alightTargets: ReadonlySet<string>,
): Generator<RawRideLeg> {
  const occurrences = graph.boardingOccurrencesByStopId.get(stopId) ?? [];
  for (const { pattern, sequence: boardSequence } of occurrences) {
    if (excludeRouteIds.has(pattern.routeId) || !allowedRouteIds.has(pattern.routeId)) continue;
    // A static guide cannot tell the passenger to wait for the second visit
    // of an indistinguishable stop on a circuit. The first occurrence is the
    // only defensible boarding position without timetable/trip-instance data.
    if (pattern.stopIds.slice(0, boardSequence).includes(stopId)) continue;
    for (
      let alightSequence = boardSequence + 1;
      alightSequence < pattern.stopIds.length;
      alightSequence += 1
    ) {
      if (!canAlight(pattern, alightSequence)) continue;
      const alightStopId = pattern.stopIds[alightSequence]!;
      if (!alightTargets.has(alightStopId)) continue;
      yield {
        pattern,
        boardStopId: stopId,
        boardSequence,
        alightStopId,
        alightSequence,
      };
    }
  }
}

const routeSearchBounds = (
  graph: GuideGraph,
  destinationStopIds: ReadonlySet<string>,
  maximumTransfers: number,
) => {
  const destinationRouteIds = new Set<string>();
  for (const stopId of destinationStopIds) {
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

  const alightTargetsByTransfersRemaining: Array<ReadonlySet<string>> = [destinationStopIds];
  for (let remaining = 1; remaining <= maximumTransfers; remaining += 1) {
    const targets = new Set<string>(destinationStopIds);
    const allowedNextRoutes = allowedRoutesByTransfersRemaining[remaining - 1]!;
    for (const [fromStopId, edges] of graph.transferEdgesFrom) {
      if (
        edges.some((edge) =>
          [...(graph.boardableRouteIdsByStopId.get(edge.toStopId) ?? [])].some((routeId) =>
            allowedNextRoutes.has(routeId),
          ),
        )
      )
        targets.add(fromStopId);
    }
    alightTargetsByTransfersRemaining.push(targets);
  }

  return { allowedRoutesByTransfersRemaining, alightTargetsByTransfersRemaining };
};

const memberStopIdsForPlaces = (
  graph: GuideGraph,
  candidates: ReadonlyArray<TransitPlaceCandidate>,
  maximum: number,
): ReadonlyArray<{ stopId: StopId; placeId: string; distance?: number }> => {
  const sorted = [...candidates]
    .sort(
      (left, right) =>
        (left.geographicDistanceMeters ?? 0) - (right.geographicDistanceMeters ?? 0) ||
        left.transitPlaceId.localeCompare(right.transitPlaceId),
    )
    .slice(0, maximum);
  const members: Array<{ stopId: StopId; placeId: string; distance?: number }> = [];
  for (const candidate of sorted) {
    const place = graph.placesById.get(candidate.transitPlaceId);
    if (place === undefined) continue;
    for (const stopId of place.memberStopIds) {
      members.push({
        stopId,
        placeId: candidate.transitPlaceId,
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

/** Compare passenger labels at the same stop with the same route history. */
const compareEquivalentStates = (left: SearchState, right: SearchState): number =>
  left.straightLineWalkDistanceMeters - right.straightLineWalkDistanceMeters ||
  (left.originDistance ?? 0) - (right.originDistance ?? 0) ||
  left.transferHubPenalty - right.transferHubPenalty ||
  (left.riddenDistanceMeters ?? Number.MAX_SAFE_INTEGER) -
    (right.riddenDistanceMeters ?? Number.MAX_SAFE_INTEGER) ||
  left.riddenStopCount - right.riddenStopCount ||
  left.originPlaceId.localeCompare(right.originPlaceId) ||
  transferEdgeKey(left.originWalk).localeCompare(transferEdgeKey(right.originWalk)) ||
  stableLegSequence(left.legs).localeCompare(stableLegSequence(right.legs));

const routeSequenceKey = (path: RawPath): string =>
  path.legs.map((leg) => leg.pattern.routeId).join(">");

const placeSequenceForRide = (graph: GuideGraph, ride: RawRideLeg): ReadonlyArray<string> => {
  const places: Array<string> = [];
  for (let sequence = ride.boardSequence; sequence <= ride.alightSequence; sequence += 1) {
    const placeId = placeIdForStop(graph, ride.pattern.stopIds[sequence]!);
    if (placeId !== undefined && places.at(-1) !== placeId) places.push(placeId);
  }
  return places;
};

/**
 * Extend a simple passenger path. Revisiting a non-adjacent transit place is a
 * cycle; with non-negative boarding and walking burden it can never improve a
 * time-independent guide.
 */
const extendVisitedPlaces = (
  graph: GuideGraph,
  state: SearchState,
  ride: RawRideLeg,
  transfer: TransferEdge | undefined,
): ReadonlyArray<string> | undefined => {
  const visited = [...state.visitedPlaceIds];
  const seen = new Set(visited);
  const extension: Array<string> = [];
  if (transfer !== undefined) {
    const transferPlace = placeIdForStop(graph, transfer.toStopId);
    if (transferPlace !== undefined) extension.push(transferPlace);
  }
  extension.push(...placeSequenceForRide(graph, ride));

  for (const placeId of extension) {
    if (visited.at(-1) === placeId) continue;
    if (seen.has(placeId)) return undefined;
    seen.add(placeId);
    visited.push(placeId);
  }
  return visited;
};

export const searchGuidePaths = Effect.fn("RouteGuide.searchGuidePaths")(function* (
  graph: GuideGraph,
  query: RouteGuideQuery,
) {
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

  const queue: Array<SearchState> = [];
  let queueIndex = 0;
  let enqueuedStates = 0;
  let expandedStates = 0;
  let budgetExceeded = false;
  const bestAt = new Map<string, SearchState>();
  const foundPaths = new Map<string, RawPath>();
  const maximumFoundPaths = Math.max(256, query.maximumAlternatives * 64);

  const enqueue = (candidate: SearchState): void => {
    const key = stateKey(candidate);
    const current = bestAt.get(key);
    if (current !== undefined && compareEquivalentStates(current, candidate) <= 0) return;
    // Bound generated work, not only dequeued work. The old late check allowed
    // millions of pending full-path states to exhaust the Worker heap.
    if (enqueuedStates >= query.maximumExpandedStates) {
      budgetExceeded = true;
      return;
    }
    bestAt.set(key, candidate);
    queue.push(candidate);
    enqueuedStates += 1;
  };

  const retainFoundPath = (candidate: RawPath): void => {
    const key = routeSequenceKey(candidate);
    const current = foundPaths.get(key);
    if (current !== undefined) {
      if (compareEquivalentPaths(graph, candidate, current) < 0) foundPaths.set(key, candidate);
      return;
    }
    if (foundPaths.size < maximumFoundPaths) {
      foundPaths.set(key, candidate);
      return;
    }
    let worst: { key: string; path: RawPath } | undefined;
    for (const [retainedKey, path] of foundPaths) {
      if (
        worst === undefined ||
        path.legs.length > worst.path.legs.length ||
        (path.legs.length === worst.path.legs.length &&
          compareEquivalentPaths(graph, path, worst.path) > 0)
      ) {
        worst = { key: retainedKey, path };
      }
    }
    if (
      worst !== undefined &&
      (candidate.legs.length < worst.path.legs.length ||
        (candidate.legs.length === worst.path.legs.length &&
          compareEquivalentPaths(graph, candidate, worst.path) < 0))
    ) {
      foundPaths.delete(worst.key);
      foundPaths.set(key, candidate);
    }
  };

  for (const origin of originMembers) {
    const originPlaceId = placeIdForStop(graph, origin.stopId) ?? origin.placeId;
    enqueue({
      stopId: origin.stopId,
      originPlaceId: origin.placeId,
      ...(origin.distance === undefined ? {} : { originDistance: origin.distance }),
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
    });
    for (const edge of graph.transferEdgesFrom.get(origin.stopId) ?? []) {
      if (!isStraightLineWalk(edge)) continue;
      const walkedPlaceId = placeIdForStop(graph, edge.toStopId);
      enqueue({
        stopId: edge.toStopId,
        originPlaceId: origin.placeId,
        ...(origin.distance === undefined ? {} : { originDistance: origin.distance }),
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
      });
    }
  }

  while (queueIndex < queue.length && expandedStates < query.maximumExpandedStates) {
    const state = queue[queueIndex++]!;
    if (bestAt.get(stateKey(state)) !== state) continue;
    expandedStates += 1;

    let reachedDestination = false;
    if (state.legs.length > 0) {
      const destination = destinationPlaceByStop.get(state.stopId);
      if (destination !== undefined) {
        retainFoundPath({
          originPlaceId: state.originPlaceId,
          destinationPlaceId: destination.placeId,
          ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
          ...(destinationDistanceByPlace.has(destination.placeId)
            ? { destinationDistance: destinationDistanceByPlace.get(destination.placeId) }
            : {}),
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
          ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
          destinationWalk: edge,
          legs: state.legs,
          transferEdges: state.transferEdges,
        });
        reachedDestination = true;
      }
      // Once the passenger is at the destination (or its disclosed connector),
      // boarding another bus is strictly worse and creates detour itineraries.
      if (reachedDestination) continue;
    }

    if (state.legs.length >= query.maximumTransfers + 1) continue;
    if (enqueuedStates >= query.maximumExpandedStates) {
      budgetExceeded = true;
      continue;
    }

    if (state.legs.length === 0) {
      const allowedRoutes = allowedRoutesByTransfersRemaining[query.maximumTransfers]!;
      const targets = alightTargetsByTransfersRemaining[query.maximumTransfers]!;
      for (const ride of expandRidesFromStop(
        graph,
        state.stopId,
        new Set(),
        allowedRoutes,
        targets,
      )) {
        const visitedPlaceIds = extendVisitedPlaces(graph, state, ride, undefined);
        if (visitedPlaceIds === undefined) continue;
        const riddenDistanceMeters = rideDistanceMeters(ride);
        enqueue({
          stopId: ride.alightStopId,
          originPlaceId: state.originPlaceId,
          ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
          ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
          transfersUsed: 0,
          straightLineWalksUsed: 0,
          legs: [ride],
          transferEdges: [],
          boardedRouteIds: [ride.pattern.routeId],
          visitedPlaceIds,
          riddenStopCount: ride.alightSequence - ride.boardSequence,
          riddenDistanceMeters,
          straightLineWalkDistanceMeters: state.straightLineWalkDistanceMeters,
          transferHubPenalty: state.transferHubPenalty,
        });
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

    for (const edge of edges) {
      if (isStraightLineWalk(edge) && state.straightLineWalksUsed >= 1) continue;
      for (const ride of expandRidesFromStop(
        graph,
        edge.toStopId,
        excludeRoutes,
        allowedRoutes,
        nextTargets,
      )) {
        if (boardedLineNames.has(ride.pattern.passengerLineName.trim().toLocaleLowerCase("en")))
          continue;
        const visitedPlaceIds = extendVisitedPlaces(graph, state, ride, edge);
        if (visitedPlaceIds === undefined) continue;
        const transferWalkDistance = isStraightLineWalk(edge) ? edge.evidence.distanceMeters : 0;
        const rideDistance = rideDistanceMeters(ride);
        enqueue({
          stopId: ride.alightStopId,
          originPlaceId: state.originPlaceId,
          ...(state.originDistance === undefined ? {} : { originDistance: state.originDistance }),
          ...(state.originWalk === undefined ? {} : { originWalk: state.originWalk }),
          transfersUsed: state.transfersUsed + 1,
          straightLineWalksUsed: state.straightLineWalksUsed + (isStraightLineWalk(edge) ? 1 : 0),
          legs: [...state.legs, ride],
          transferEdges: [...state.transferEdges, edge],
          boardedRouteIds: [...state.boardedRouteIds, ride.pattern.routeId],
          visitedPlaceIds,
          riddenStopCount: state.riddenStopCount + ride.alightSequence - ride.boardSequence,
          riddenDistanceMeters:
            state.riddenDistanceMeters === undefined || rideDistance === undefined
              ? undefined
              : state.riddenDistanceMeters + rideDistance,
          straightLineWalkDistanceMeters:
            state.straightLineWalkDistanceMeters + transferWalkDistance,
          transferHubPenalty:
            state.transferHubPenalty + transferHubPenaltyForStop(graph, state.stopId),
        });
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
  const actionable = groupInterchangeablePaths(graph, rideablePaths);
  const alternatives = selectPassengerAlternatives(actionable, query.maximumAlternatives);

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
