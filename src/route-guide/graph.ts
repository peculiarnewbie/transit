import { Effect, Schema } from "effect";

import {
  type BoardingPolicy,
  NetworkSnapshot,
  type Route,
  type RoutePattern,
  type Stop,
  type StopId,
  type Transfer,
  type Trip,
} from "../domain/transit/index.js";
import {
  projectDirectionEvidence,
  type PatternDirectionEvidence,
} from "../discovery/transit/direction-evidence.js";
import {
  type TransitPlace,
  type TransitPlaceIndex,
  TransitPlaceProjection,
} from "../discovery/transit/index.js";
import {
  indexReviewedDirectionLabels,
  type ReviewedDirectionLabel,
  type ReviewedDirectionLabelSet,
  selectDirectionLabel,
  type SelectedDirectionLabel,
} from "./direction-label.js";
import type { GuideLineCatalog, LineProfile, StopInfrastructure } from "./line-profile.js";
import { MalformedGuideGraph } from "./model.js";

export type BoardAlightPolicy = "Allowed" | "Forbidden";

export interface PatternStopPolicy {
  readonly stopId: StopId;
  readonly sequence: number;
  readonly pickup: BoardAlightPolicy;
  readonly dropOff: BoardAlightPolicy;
}

export interface GuidePattern {
  readonly patternId: string;
  readonly routeId: string;
  readonly passengerLineName: string;
  readonly stopIds: ReadonlyArray<StopId>;
  readonly policies: ReadonlyArray<PatternStopPolicy>;
  readonly geometryId: string | undefined;
  readonly direction: SelectedDirectionLabel;
  readonly evidence: PatternDirectionEvidence;
  readonly collapsedTripCount: number;
  /** Geographic distance profile, precomputed for O(1) leg costs. */
  readonly cumulativeDistanceMeters: ReadonlyArray<number>;
  readonly cumulativeUnknownDistanceCount: ReadonlyArray<number>;
  /** Out-and-back patterns: the headed-to end depends on where the passenger boards. */
  readonly loopDirection?: LoopDirection;
}

/**
 * TransJakarta publishes out-and-back trips as one pattern whose headsign
 * names both ends ("Senayan BANK Jakarta dan Ragunan"). Boarding before the
 * turnaround heads to the far end; boarding at or after it heads back.
 */
export interface LoopDirection {
  readonly turnaroundSequence: number;
  readonly outboundLabel: string;
  readonly returnLabel: string;
  /**
   * Single-headsign circular patterns keep their published label except where
   * that label names the boarding stop itself ("arah Monas" at Monas).
   */
  readonly onlyAtSequences?: ReadonlyArray<number>;
}

export interface BoardingOccurrence {
  readonly pattern: GuidePattern;
  readonly sequence: number;
}

export interface TransferEdge {
  readonly fromStopId: StopId;
  readonly toStopId: StopId;
  readonly evidence:
    | { readonly _tag: "SameStop" }
    | { readonly _tag: "SourceStation"; readonly parentStopId: StopId }
    | {
        readonly _tag: "PublishedTransfer";
        readonly kind: "Recommended" | "Timed" | "MinimumTime";
      }
    | { readonly _tag: "StraightLineWalk"; readonly distanceMeters: number };
}

/**
 * We expose only a small walking-link radius until pedestrian-network routing
 * is available. Distances are geographic straight lines, not walkable paths.
 */
export const MAX_STRAIGHT_LINE_WALK_METERS = 400;
// Closely adjacent, separately named stops can be valid entry points to very
// different lines (for example, a station stop beside a feeder stop). Exclude
// only zero-distance duplicates, which would add no passenger action.
const MIN_STRAIGHT_LINE_WALK_METERS = 1;
const WALK_GRID_DEGREES = 0.004;

export interface GuideGraphValidationFinding {
  readonly _tag:
    | "MissingPlaceMember"
    | "BrokenPattern"
    | "DirectionConflict"
    | "UnusableTransferEndpoint"
    | "ExcludedPattern";
  readonly detail: string;
}

export interface GuideGraph {
  readonly sourceArtifactVersion: string;
  readonly snapshot: NetworkSnapshot;
  readonly places: TransitPlaceIndex;
  readonly stopsById: ReadonlyMap<string, Stop>;
  readonly routesById: ReadonlyMap<string, Route>;
  readonly placeIdByStopId: ReadonlyMap<string, string>;
  readonly placesById: ReadonlyMap<string, TransitPlace>;
  readonly patterns: ReadonlyArray<GuidePattern>;
  readonly patternsByStopId: ReadonlyMap<string, ReadonlyArray<GuidePattern>>;
  readonly boardingOccurrencesByStopId: ReadonlyMap<string, ReadonlyArray<BoardingOccurrence>>;
  readonly boardableRouteIdsByStopId: ReadonlyMap<string, ReadonlySet<string>>;
  readonly alightableRouteIdsByStopId: ReadonlyMap<string, ReadonlySet<string>>;
  readonly predecessorRouteIdsByRouteId: ReadonlyMap<string, ReadonlySet<string>>;
  readonly transferEdgesFrom: ReadonlyMap<string, ReadonlyArray<TransferEdge>>;
  readonly siblingStopIdsByStopId: ReadonlyMap<string, ReadonlyArray<StopId>>;
  readonly findings: ReadonlyArray<GuideGraphValidationFinding>;
  readonly duplicateSequenceCollapseCount: number;
  /** Empty when no route catalog was supplied; category levers then have no effect. */
  readonly lineProfileByRouteId: ReadonlyMap<string, LineProfile>;
  readonly stopInfrastructureById: ReadonlyMap<string, StopInfrastructure>;
}

const passengerLineName = (route: Route): string =>
  route.shortName?.trim() || route.longName?.trim() || route.id;

const policyAllows = (policy: BoardingPolicy): BoardAlightPolicy =>
  policy === "Forbidden" ? "Forbidden" : "Allowed";

const derivePolicies = (
  pattern: RoutePattern,
  trips: ReadonlyArray<Trip>,
): ReadonlyArray<PatternStopPolicy> | undefined => {
  const scheduled = trips.filter((trip) => trip.availability._tag === "Scheduled");
  if (scheduled.length === 0) {
    return pattern.stopIds.map((stopId, sequence) => ({
      stopId,
      sequence,
      pickup: sequence < pattern.stopIds.length - 1 ? ("Allowed" as const) : ("Forbidden" as const),
      dropOff: sequence > 0 ? ("Allowed" as const) : ("Forbidden" as const),
    }));
  }

  const policies: Array<PatternStopPolicy> = [];
  for (let sequence = 0; sequence < pattern.stopIds.length; sequence += 1) {
    const stopId = pattern.stopIds[sequence]!;
    let pickup: BoardAlightPolicy = "Forbidden";
    let dropOff: BoardAlightPolicy = "Forbidden";
    for (const trip of scheduled) {
      if (trip.availability._tag !== "Scheduled") continue;
      const stopTime = trip.availability.stopTimes[sequence];
      if (stopTime === undefined || stopTime.stopId !== stopId) return undefined;
      if (policyAllows(stopTime.pickupPolicy) === "Allowed") pickup = "Allowed";
      if (policyAllows(stopTime.dropOffPolicy) === "Allowed") dropOff = "Allowed";
    }
    policies.push({ stopId, sequence, pickup, dropOff });
  }
  return policies;
};

const sequenceKey = (routeId: string, stopIds: ReadonlyArray<string>) =>
  `${routeId}|${stopIds.join(">")}`;

const pushMap = <K, V>(map: Map<K, Array<V>>, key: K, value: V): void => {
  const values = map.get(key);
  if (values === undefined) map.set(key, [value]);
  else values.push(value);
};

const buildSiblingIndex = (stops: ReadonlyArray<Stop>) => {
  const stopsById = new Map(stops.map((stop) => [stop.id, stop]));
  const childrenByParent = new Map<string, Array<StopId>>();
  for (const stop of stops) {
    if (stop.parentStopId === undefined) continue;
    pushMap(childrenByParent, stop.parentStopId, stop.id);
  }
  const siblingStopIdsByStopId = new Map<string, Array<StopId>>();
  for (const stop of stops) {
    const siblings = new Set<StopId>();
    siblings.add(stop.id);
    if (stop.parentStopId !== undefined) {
      for (const child of childrenByParent.get(stop.parentStopId) ?? []) siblings.add(child);
      siblings.add(stop.parentStopId);
      const parent = stopsById.get(stop.parentStopId);
      if (parent?.parentStopId !== undefined) {
        for (const child of childrenByParent.get(parent.parentStopId) ?? []) siblings.add(child);
      }
    }
    for (const child of childrenByParent.get(stop.id) ?? []) siblings.add(child);
    siblingStopIdsByStopId.set(
      stop.id,
      [...siblings].sort((left, right) => left.localeCompare(right)),
    );
  }
  return { childrenByParent, siblingStopIdsByStopId };
};

const transferAllowed = (transfer: Transfer) =>
  transfer.kind === "Recommended" || transfer.kind === "Timed" || transfer.kind === "MinimumTime";

export const stopDistanceMeters = (left: Stop, right: Stop): number | undefined => {
  if (left.location._tag !== "Placed" || right.location._tag !== "Placed") return undefined;
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(right.location.latitude - left.location.latitude);
  const longitudeDelta = radians(right.location.longitude - left.location.longitude);
  const latitudeLeft = radians(left.location.latitude);
  const latitudeRight = radians(right.location.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitudeLeft) * Math.cos(latitudeRight) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(haversine)));
};

const cumulativePatternDistanceMeters = (
  stopIds: ReadonlyArray<StopId>,
  stopsById: ReadonlyMap<string, Stop>,
): {
  readonly distanceMeters: ReadonlyArray<number>;
  readonly unknownDistanceCount: ReadonlyArray<number>;
} => {
  const distanceMeters: Array<number> = [0];
  const unknownDistanceCount: Array<number> = [0];
  for (let sequence = 1; sequence < stopIds.length; sequence += 1) {
    const previous = stopsById.get(stopIds[sequence - 1]!);
    const current = stopsById.get(stopIds[sequence]!);
    const distance =
      previous === undefined || current === undefined
        ? undefined
        : stopDistanceMeters(previous, current);
    distanceMeters.push(distanceMeters[sequence - 1]! + (distance ?? 0));
    unknownDistanceCount.push(
      unknownDistanceCount[sequence - 1]! + (distance === undefined ? 1 : 0),
    );
  }
  return { distanceMeters, unknownDistanceCount };
};

const normalizedPlaceName = (name: string): string =>
  name
    .toLocaleLowerCase("id")
    .replace(/\b(term\.|terminal|stasiun|st\.|halte|sbr\.|transport hub)\s*/g, "")
    .replace(/\s+(arah\s+\S+|\d+)$/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const namesMatch = (left: string, right: string): boolean => {
  const a = normalizedPlaceName(left);
  const b = normalizedPlaceName(right);
  return a !== "" && b !== "" && (a.includes(b) || b.includes(a));
};

/** Derive boarding-dependent direction labels for "A dan B" or closed-loop patterns. */
export const loopDirectionFor = (
  stopIds: ReadonlyArray<StopId>,
  headsign: string,
  stopsById: ReadonlyMap<string, Stop>,
): LoopDirection | undefined => {
  const stops = stopIds.map((stopId) => stopsById.get(stopId));
  const first = stops[0];
  const last = stops.at(-1);
  if (first === undefined || last === undefined || stops.length < 3) return undefined;
  const parts = headsign
    .split(/\s+dan\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
  const closedLoop = first.id === last.id || namesMatch(first.name, last.name);
  if (parts.length < 2 && !closedLoop) return undefined;
  const selfNamingSequences =
    parts.length < 2
      ? stops.flatMap((stop, index) =>
          stop !== undefined && namesMatch(stop.name, headsign) ? [index] : [],
        )
      : [];
  if (parts.length < 2 && selfNamingSequences.length === 0) return undefined;

  // Usually "<turnaround> dan <start>"; fall back to the last part as the start.
  const namedStart = parts.findIndex((part) =>
    namesMatch(part.split(/\s+via\s+/i)[0]!, first.name),
  );
  // The feed writes "<turnaround> dan <start>"; abbreviations ("JIS") defeat name matching.
  const startIndex = namedStart >= 0 ? namedStart : parts.length - 1;
  const startPart = parts.length >= 2 ? (parts[startIndex] ?? parts.at(-1)!) : undefined;
  const farParts = parts.length >= 2 ? parts.filter((_, index) => index !== startIndex) : [];

  let turnaroundSequence = -1;
  for (const part of farParts) {
    const name = part.split(/\s+via\s+/i)[0]!;
    turnaroundSequence = stops.findIndex(
      (stop, index) =>
        index > 0 && index < stops.length - 1 && stop !== undefined && namesMatch(stop.name, name),
    );
    if (turnaroundSequence > 0) break;
  }
  if (turnaroundSequence <= 0) {
    // No name match: the geographically farthest stop from the start is the turnaround.
    let farthest = -1;
    stops.forEach((stop, index) => {
      if (index === 0 || index === stops.length - 1 || stop === undefined) return;
      const distance = stopDistanceMeters(first, stop) ?? -1;
      if (distance > farthest) {
        farthest = distance;
        turnaroundSequence = index;
      }
    });
  }
  if (turnaroundSequence <= 0) return undefined;
  const turnaround = stops[turnaroundSequence]!;
  return {
    turnaroundSequence,
    outboundLabel: farParts.length > 0 ? farParts.join(" / ") : turnaround.name,
    returnLabel: startPart ?? headsign,
    ...(parts.length < 2 ? { onlyAtSequences: selfNamingSequences } : {}),
  };
};

/** Passenger direction for a ride boarded at `sequence` of this pattern. */
export const directionLabelForBoarding = (pattern: GuidePattern, sequence: number): string => {
  const loop = pattern.loopDirection;
  if (loop === undefined) return pattern.direction.label;
  if (loop.onlyAtSequences !== undefined)
    return loop.onlyAtSequences.includes(sequence) && sequence < loop.turnaroundSequence
      ? loop.outboundLabel
      : pattern.direction.label;
  return sequence < loop.turnaroundSequence ? loop.outboundLabel : loop.returnLabel;
};

const walkingCellKey = (latitude: number, longitude: number) =>
  `${Math.floor(latitude / WALK_GRID_DEGREES)}:${Math.floor(longitude / WALK_GRID_DEGREES)}`;

/**
 * Build bounded local links with a spatial grid rather than comparing every
 * stop pair. Different transit places only: platform and published transfers
 * retain their more trustworthy evidence.
 */
const addStraightLineWalkEdges = (
  transferEdgesFrom: Map<string, Array<TransferEdge>>,
  stops: ReadonlyArray<Stop>,
  placeIdByStopId: ReadonlyMap<string, string>,
) => {
  const placedStops = stops.filter((stop) => stop.location._tag === "Placed");
  const stopsByCell = new Map<string, Array<Stop>>();
  for (const stop of placedStops) {
    const location = stop.location;
    if (location._tag !== "Placed") continue;
    pushMap(stopsByCell, walkingCellKey(location.latitude, location.longitude), stop);
  }

  for (const stop of placedStops) {
    const location = stop.location;
    if (location._tag !== "Placed") continue;
    const latitudeCell = Math.floor(location.latitude / WALK_GRID_DEGREES);
    const longitudeCell = Math.floor(location.longitude / WALK_GRID_DEGREES);
    for (let latitudeOffset = -1; latitudeOffset <= 1; latitudeOffset += 1) {
      for (let longitudeOffset = -1; longitudeOffset <= 1; longitudeOffset += 1) {
        const candidates =
          stopsByCell.get(`${latitudeCell + latitudeOffset}:${longitudeCell + longitudeOffset}`) ??
          [];
        for (const other of candidates) {
          if (stop.id.localeCompare(other.id) >= 0) continue;
          const stopPlaceId = placeIdByStopId.get(stop.id);
          const otherPlaceId = placeIdByStopId.get(other.id);
          if (
            stopPlaceId === undefined ||
            otherPlaceId === undefined ||
            stopPlaceId === otherPlaceId
          )
            continue;
          const distance = stopDistanceMeters(stop, other);
          if (
            distance === undefined ||
            distance < MIN_STRAIGHT_LINE_WALK_METERS ||
            distance > MAX_STRAIGHT_LINE_WALK_METERS
          )
            continue;
          const distanceMeters = Math.round(distance);
          pushMap(transferEdgesFrom, stop.id, {
            fromStopId: stop.id,
            toStopId: other.id,
            evidence: { _tag: "StraightLineWalk", distanceMeters },
          });
          pushMap(transferEdgesFrom, other.id, {
            fromStopId: other.id,
            toStopId: stop.id,
            evidence: { _tag: "StraightLineWalk", distanceMeters },
          });
        }
      }
    }
  }
};

export interface CompileGuideGraphOptions {
  readonly snapshot: unknown;
  readonly sourceArtifactVersion: string;
  readonly placeIndex?: TransitPlaceIndex;
  readonly overrides?: unknown;
  readonly reviewedDirectionLabels?: ReviewedDirectionLabelSet;
  /** Line categories and stop infrastructure for category levers; optional. */
  readonly lineCatalog?: GuideLineCatalog;
}

export const compileGuideGraph = Effect.fn("RouteGuide.compileGuideGraph")(function* (
  options: CompileGuideGraphOptions,
) {
  const snapshot = yield* Schema.decodeUnknownEffect(NetworkSnapshot)(options.snapshot).pipe(
    Effect.mapError(
      (error) => new MalformedGuideGraph({ reason: `Snapshot decode failed: ${String(error)}` }),
    ),
  );

  const places =
    options.placeIndex ??
    (yield* TransitPlaceProjection.project({
      snapshot: options.snapshot,
      sourceArtifactVersion: options.sourceArtifactVersion,
      ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
    }).pipe(
      Effect.mapError(
        (error) =>
          new MalformedGuideGraph({
            reason: `Transit place projection failed: ${error._tag}${
              "stopId" in error ? ` stopId=${String(error.stopId)}` : ""
            }${"reason" in error ? ` (${String(error.reason)})` : ""}`,
          }),
      ),
    ));

  const directionReport = yield* projectDirectionEvidence(snapshot, options.sourceArtifactVersion);
  const evidenceByPattern = new Map(
    directionReport.patterns.map((evidence) => [evidence.patternId, evidence]),
  );
  const reviewedByPattern = options.reviewedDirectionLabels
    ? indexReviewedDirectionLabels(options.reviewedDirectionLabels)
    : new Map<string, ReviewedDirectionLabel>();

  const stopsById = new Map<string, Stop>(snapshot.stops.map((stop) => [stop.id as string, stop]));
  const routesById = new Map<string, Route>(
    snapshot.routes.map((route) => [route.id as string, route]),
  );
  const tripsByPattern = new Map<string, Array<Trip>>();
  for (const trip of snapshot.trips) {
    pushMap(tripsByPattern, trip.patternId, trip);
  }

  const findings: Array<GuideGraphValidationFinding> = [];
  for (const [stopId, placeId] of Object.entries(places.placeIdByStopId)) {
    if (!stopsById.has(stopId)) {
      findings.push({
        _tag: "MissingPlaceMember",
        detail: `Place ${placeId} references missing stop ${stopId}`,
      });
    }
  }

  const { siblingStopIdsByStopId } = buildSiblingIndex(snapshot.stops);
  const transferEdgesFrom = new Map<string, Array<TransferEdge>>();

  for (const stop of snapshot.stops) {
    pushMap(transferEdgesFrom, stop.id, {
      fromStopId: stop.id,
      toStopId: stop.id,
      evidence: { _tag: "SameStop" },
    });
    for (const siblingId of siblingStopIdsByStopId.get(stop.id) ?? []) {
      if (siblingId === stop.id) continue;
      const sibling = stopsById.get(siblingId);
      const parentStopId = stop.parentStopId ?? sibling?.parentStopId ?? stop.id;
      pushMap(transferEdgesFrom, stop.id, {
        fromStopId: stop.id,
        toStopId: siblingId,
        evidence: { _tag: "SourceStation", parentStopId },
      });
    }
  }

  for (const transfer of snapshot.transfers) {
    if (!transferAllowed(transfer)) continue;
    if (!stopsById.has(transfer.fromStopId) || !stopsById.has(transfer.toStopId)) {
      findings.push({
        _tag: "UnusableTransferEndpoint",
        detail: `Transfer ${transfer.fromStopId} → ${transfer.toStopId} has missing endpoint`,
      });
      continue;
    }
    pushMap(transferEdgesFrom, transfer.fromStopId, {
      fromStopId: transfer.fromStopId,
      toStopId: transfer.toStopId,
      evidence: {
        _tag: "PublishedTransfer",
        kind: transfer.kind as "Recommended" | "Timed" | "MinimumTime",
      },
    });
  }

  const seenSequences = new Map<string, GuidePattern>();
  let duplicateSequenceCollapseCount = 0;
  const guidePatterns: Array<GuidePattern> = [];

  for (const pattern of [...snapshot.patterns].sort((left, right) =>
    left.id.localeCompare(right.id),
  )) {
    const route = routesById.get(pattern.routeId);
    if (route === undefined) {
      findings.push({
        _tag: "BrokenPattern",
        detail: `Pattern ${pattern.id} references missing route ${pattern.routeId}`,
      });
      continue;
    }
    if (pattern.stopIds.length < 2) {
      findings.push({
        _tag: "BrokenPattern",
        detail: `Pattern ${pattern.id} has fewer than two stops`,
      });
      continue;
    }
    const missingStop = pattern.stopIds.find((stopId) => !stopsById.has(stopId));
    if (missingStop !== undefined) {
      findings.push({
        _tag: "BrokenPattern",
        detail: `Pattern ${pattern.id} references missing stop ${missingStop}`,
      });
      continue;
    }

    const trips = tripsByPattern.get(pattern.id) ?? [];
    const policies = derivePolicies(pattern, trips);
    if (policies === undefined) {
      findings.push({
        _tag: "ExcludedPattern",
        detail: `Pattern ${pattern.id} has inconsistent stop-time alignment`,
      });
      continue;
    }

    const evidence = evidenceByPattern.get(pattern.id);
    if (evidence === undefined) {
      findings.push({
        _tag: "DirectionConflict",
        detail: `Pattern ${pattern.id} has no direction evidence`,
      });
      continue;
    }
    if (evidence.classification === "ConflictingTripHeadsigns") {
      findings.push({
        _tag: "DirectionConflict",
        detail: `Pattern ${pattern.id} has conflicting trip headsigns`,
      });
    }

    const direction = yield* selectDirectionLabel(evidence, reviewedByPattern);
    const key = sequenceKey(pattern.routeId, pattern.stopIds);
    const existing = seenSequences.get(key);
    if (existing !== undefined) {
      duplicateSequenceCollapseCount += 1;
      continue;
    }

    const distanceProfile = cumulativePatternDistanceMeters(pattern.stopIds, stopsById);
    const guidePattern: GuidePattern = {
      patternId: pattern.id,
      routeId: pattern.routeId,
      passengerLineName: passengerLineName(route),
      stopIds: pattern.stopIds,
      policies,
      geometryId: pattern.geometryId,
      direction,
      evidence,
      collapsedTripCount: Math.max(1, trips.length),
      cumulativeDistanceMeters: distanceProfile.distanceMeters,
      cumulativeUnknownDistanceCount: distanceProfile.unknownDistanceCount,
    };
    const loopDirection = loopDirectionFor(pattern.stopIds, direction.label, stopsById);
    if (loopDirection !== undefined) Object.assign(guidePattern, { loopDirection });
    seenSequences.set(key, guidePattern);
    guidePatterns.push(guidePattern);
  }

  const patternsByStopId = new Map<string, Array<GuidePattern>>();
  const boardingOccurrencesByStopId = new Map<string, Array<BoardingOccurrence>>();
  const boardableRouteIdsByStopId = new Map<string, Set<string>>();
  const alightableRouteIdsByStopId = new Map<string, Set<string>>();
  for (const pattern of guidePatterns) {
    for (const stopId of new Set(pattern.stopIds)) pushMap(patternsByStopId, stopId, pattern);
    for (let sequence = 0; sequence < pattern.stopIds.length; sequence += 1) {
      const stopId = pattern.stopIds[sequence]!;
      if (canBoard(pattern, sequence)) {
        pushMap(boardingOccurrencesByStopId, stopId, { pattern, sequence });
        const routes = boardableRouteIdsByStopId.get(stopId) ?? new Set<string>();
        routes.add(pattern.routeId);
        boardableRouteIdsByStopId.set(stopId, routes);
      }
      if (canAlight(pattern, sequence)) {
        const routes = alightableRouteIdsByStopId.get(stopId) ?? new Set<string>();
        routes.add(pattern.routeId);
        alightableRouteIdsByStopId.set(stopId, routes);
      }
    }
  }

  const placeIdByStopId = new Map(Object.entries(places.placeIdByStopId));
  addStraightLineWalkEdges(transferEdgesFrom, snapshot.stops, placeIdByStopId);

  for (const edges of transferEdgesFrom.values()) {
    edges.sort(
      (left, right) =>
        left.toStopId.localeCompare(right.toStopId) ||
        left.evidence._tag.localeCompare(right.evidence._tag),
    );
  }

  const predecessorRouteIdsByRouteId = new Map<string, Set<string>>();
  for (const [fromStopId, edges] of transferEdgesFrom) {
    const fromRoutes = alightableRouteIdsByStopId.get(fromStopId) ?? new Set<string>();
    for (const edge of edges) {
      const toRoutes = boardableRouteIdsByStopId.get(edge.toStopId) ?? new Set<string>();
      for (const toRouteId of toRoutes) {
        const predecessors = predecessorRouteIdsByRouteId.get(toRouteId) ?? new Set<string>();
        for (const fromRouteId of fromRoutes) {
          if (fromRouteId !== toRouteId) predecessors.add(fromRouteId);
        }
        predecessorRouteIdsByRouteId.set(toRouteId, predecessors);
      }
    }
  }

  return {
    sourceArtifactVersion: options.sourceArtifactVersion,
    snapshot,
    places,
    stopsById,
    routesById,
    placeIdByStopId,
    placesById: new Map(Object.entries(places.placesById)),
    patterns: guidePatterns,
    patternsByStopId,
    boardingOccurrencesByStopId,
    boardableRouteIdsByStopId,
    alightableRouteIdsByStopId,
    predecessorRouteIdsByRouteId,
    transferEdgesFrom,
    siblingStopIdsByStopId,
    findings,
    duplicateSequenceCollapseCount,
    lineProfileByRouteId: new Map(Object.entries(options.lineCatalog?.lines ?? {})),
    stopInfrastructureById: new Map(Object.entries(options.lineCatalog?.stops ?? {})),
  } satisfies GuideGraph;
});

export const placeIdForStop = (graph: GuideGraph, stopId: string): string | undefined =>
  graph.placeIdByStopId.get(stopId);

export const canBoard = (pattern: GuidePattern, sequence: number): boolean =>
  pattern.policies[sequence]?.pickup === "Allowed";

export const canAlight = (pattern: GuidePattern, sequence: number): boolean =>
  pattern.policies[sequence]?.dropOff === "Allowed";

export const parentStationChildren = (
  graph: GuideGraph,
  parentStopId: string,
): ReadonlyArray<StopId> => {
  const children: Array<StopId> = [];
  for (const stop of graph.snapshot.stops) {
    if (stop.parentStopId === parentStopId) children.push(stop.id);
  }
  return children.sort((left, right) => left.localeCompare(right));
};
