import { Context, Effect, Layer, Schema } from "effect";

import { PlaceDiscoveryFailure } from "../discovery/place/model.js";
import * as PassengerPlaceDiscovery from "../discovery/place/service.js";
import { TransitPlaceProjection } from "../discovery/transit/index.js";
import { NetworkSnapshot, type Stop } from "../domain/transit/index.js";
import type { GuideGraph } from "../route-guide/graph.js";
import { projectInstructions } from "../route-guide/instructions.js";
import { selectPassengerAlternatives } from "../route-guide/itinerary-policy.js";
import type {
  GuideAlternative,
  RouteGuideError,
  RouteGuideQuery,
  RouteGuideResult,
} from "../route-guide/model.js";
import { RouteGuide } from "../route-guide/index.js";
import {
  GuidePolicy,
  guideCost,
  withOverrides,
  type GuidePolicy as GuidePolicyType,
} from "../route-guide/guide-policy.js";
import routeGuidePolicyConfig from "../../config/route-guide-policy.json";
import guideLineCatalogJson from "../../public/artifacts/route-catalog/transjakarta-20260630-v2-catalog-v1.guide.json";
import { GuideLineCatalog } from "../route-guide/line-profile.js";
import { ArtifactStore } from "./artifact-store.js";
import { GuideResultCache } from "./guide-result-cache.js";
import { PlaceArtifactStore } from "./place-artifact-store.js";
import {
  type ArtifactVersionsResponse,
  type CoverageDisclosure,
  type NearbyTransitResponse,
  type PassengerGuideAlternative,
  type PlaceSearchResponse,
  type RouteGuideResponse,
  type SelectedPlace,
  type TransitEndpointCandidate,
  NearbyTransitRequest as NearbyTransitRequestSchema,
  PlaceSearchRequest as PlaceSearchRequestSchema,
  RouteGuideRequest as RouteGuideRequestSchema,
} from "./route-helper-contracts.js";

const haversineMeters = (
  from: { readonly latitude: number; readonly longitude: number },
  to: { readonly latitude: number; readonly longitude: number },
): number => {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(haversine)));
};

export class InvalidRouteHelperQuery extends Schema.TaggedErrorClass<InvalidRouteHelperQuery>()(
  "RouteHelperQuery.InvalidQuery",
  {
    reason: Schema.String,
  },
) {}

export class IncompatibleArtifacts extends Schema.TaggedErrorClass<IncompatibleArtifacts>()(
  "RouteHelperQuery.IncompatibleArtifacts",
  {
    reason: Schema.String,
    networkArtifactVersion: Schema.String,
    requiredNetworkArtifactVersion: Schema.String,
  },
) {}

/** Deployed ranking and search levers; invalid configuration fails at startup. */
export const deployedGuidePolicy: GuidePolicyType =
  Schema.decodeUnknownSync(GuidePolicy)(routeGuidePolicyConfig);

const formatLineList = (names: ReadonlyArray<string>): string => {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} atau ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, atau ${names[names.length - 1]}`;
};

const differenceSummary = (
  alternative: GuideAlternative,
  index: number,
  all: ReadonlyArray<GuideAlternative>,
): string => {
  if (all.length === 1) return "Rute utama";
  const baseline = all[0]!;
  if (index === 0) {
    if (alternative.metrics.transferCount === 0) return "Langsung, tanpa pindah";
    return `${alternative.metrics.transferCount} kali pindah`;
  }
  if (alternative.metrics.transferCount < baseline.metrics.transferCount) {
    return "Lebih sedikit pindah";
  }
  if (alternative.metrics.transferCount > baseline.metrics.transferCount) {
    return "Lebih banyak pindah";
  }
  const baseBoard = baseline.rideSteps[0]?.boarding.placeName;
  const board = alternative.rideSteps[0]?.boarding.placeName;
  if (baseBoard !== undefined && board !== undefined && baseBoard !== board) {
    return `Naik di ${board}`;
  }
  const baseLines = baseline.rideSteps[0]?.lineOptions.map((o) => o.passengerLineName).join("/");
  const lines = alternative.rideSteps[0]?.lineOptions.map((o) => o.passengerLineName).join("/");
  if (baseLines !== undefined && lines !== undefined && baseLines !== lines) {
    return `Jalur ${lines}`;
  }
  return `Alternatif ${index + 1}`;
};

/**
 * Platform and direction variants can produce several graph paths for the
 * same ordered lines. Keep one closest passenger decision; the search layer
 * has already chosen the useful direction and transfer realization.
 */
export const distinctPassengerAlternatives = (
  alternatives: ReadonlyArray<GuideAlternative>,
  policy: GuidePolicyType = deployedGuidePolicy,
): ReadonlyArray<GuideAlternative> => {
  const byJourney = new Map<string, GuideAlternative>();
  const cost = (alternative: GuideAlternative) => guideCost(alternative.metrics, policy);
  for (const alternative of alternatives) {
    const instructions = projectInstructions(alternative);
    const key = JSON.stringify(
      instructions.rideSteps.map((step) => ({
        lines: [...step.lineBadges].sort(),
      })),
    );
    const current = byJourney.get(key);
    if (current === undefined || cost(alternative) < cost(current)) byJourney.set(key, alternative);
  }
  return [...byJourney.values()].sort((left, right) => cost(left) - cost(right));
};

const guideCandidatesFor = (
  candidates: ReadonlyArray<TransitEndpointCandidate>,
): RouteGuideQuery["origins"] =>
  candidates.map((candidate) => ({
    transitPlaceId: candidate.transitPlaceId,
    ...(candidate.geographicDistanceMeters === undefined
      ? {}
      : { geographicDistanceMeters: candidate.geographicDistanceMeters }),
  }));

const exactGuideCandidateFor = (place: SelectedPlace): RouteGuideQuery["origins"] | undefined =>
  place.transitPlaceId === undefined
    ? undefined
    : [{ transitPlaceId: place.transitPlaceId, geographicDistanceMeters: 0 }];

/**
 * Round access distances for ranking and cache keys, so nearby pins share
 * results; the passenger still sees the exact distances (see below).
 */
const quantizedCandidates = (
  candidates: RouteGuideQuery["origins"],
  quantumMeters: number,
): RouteGuideQuery["origins"] =>
  quantumMeters <= 0
    ? candidates
    : candidates.map((candidate) =>
        candidate.geographicDistanceMeters === undefined
          ? candidate
          : {
              ...candidate,
              geographicDistanceMeters:
                Math.round(candidate.geographicDistanceMeters / quantumMeters) * quantumMeters,
            },
      );

const candidateKeyParts = (candidates: RouteGuideQuery["origins"]) =>
  candidates
    .map((candidate) => [
      candidate.transitPlaceId,
      candidate.geographicDistanceMeters ?? null,
      candidate.rankingPenaltyMeters ?? 0,
    ])
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])));

const distancesByPlace = (candidates: RouteGuideQuery["origins"]) =>
  new Map(
    candidates.flatMap((candidate) =>
      candidate.geographicDistanceMeters === undefined
        ? []
        : [[candidate.transitPlaceId as string, candidate.geographicDistanceMeters] as const],
    ),
  );

/** Put the request's exact access distances back into a (possibly shared) result. */
const withExactAccessDistances = (
  alternative: PassengerGuideAlternative,
  origins: ReadonlyMap<string, number>,
  destinations: ReadonlyMap<string, number>,
): PassengerGuideAlternative => {
  const patch = <M extends PassengerGuideAlternative["metrics"]>(metrics: M): M => {
    const origin = origins.get(alternative.origin.transitPlaceId);
    const destination = destinations.get(alternative.destination.transitPlaceId);
    return {
      ...metrics,
      ...(metrics.originCandidateDistanceMeters === undefined || origin === undefined
        ? {}
        : { originCandidateDistanceMeters: origin }),
      ...(metrics.destinationCandidateDistanceMeters === undefined || destination === undefined
        ? {}
        : { destinationCandidateDistanceMeters: destination }),
    };
  };
  return {
    ...alternative,
    metrics: patch(alternative.metrics),
    alternative: { ...alternative.alternative, metrics: patch(alternative.alternative.metrics) },
  };
};

const placedCoordinate = (stop: Stop): readonly [number, number] | undefined =>
  stop.location._tag === "Placed" ? [stop.location.longitude, stop.location.latitude] : undefined;

const nearestCoordinateIndexes = (
  geometry: ReadonlyArray<readonly [number, number]>,
  coordinate: readonly [number, number],
) =>
  geometry
    .map((candidate, index) => {
      const longitudeDelta = candidate[0] - coordinate[0];
      const latitudeDelta = candidate[1] - coordinate[1];
      return { index, distance: longitudeDelta * longitudeDelta + latitudeDelta * latitudeDelta };
    })
    .sort((left, right) => left.distance - right.distance)
    .slice(0, 8);

const simplifyGeometry = (coordinates: ReadonlyArray<readonly [number, number]>) => {
  const first = coordinates[0];
  if (first === undefined) return [];
  const simplified: Array<readonly [number, number]> = [first];
  let previous = first;
  for (const coordinate of coordinates.slice(1, -1)) {
    const longitudeDelta = coordinate[0] - previous[0];
    const latitudeDelta = coordinate[1] - previous[1];
    if (longitudeDelta * longitudeDelta + latitudeDelta * latitudeDelta < 0.00005 ** 2) continue;
    simplified.push(coordinate);
    previous = coordinate;
  }
  const last = coordinates.at(-1);
  if (last !== undefined && (last[0] !== previous[0] || last[1] !== previous[1]))
    simplified.push(last);
  return simplified;
};

interface RideStepGeometry {
  readonly color: string;
  readonly boardingCoordinate?: readonly [number, number];
  readonly alightingCoordinate?: readonly [number, number];
  readonly coordinates?: ReadonlyArray<readonly [number, number]>;
}

/** Geometry and published color for each ride step, aligned with `alternative.rideSteps`. */
const rideStepGeometriesFor = (
  graph: GuideGraph,
  geometryById: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>,
  routeColorById: ReadonlyMap<string, string>,
  alternative: GuideAlternative,
): ReadonlyArray<RideStepGeometry> =>
  alternative.rideSteps.map((step): RideStepGeometry => {
    const option = step.lineOptions[0];
    const color =
      (option === undefined ? undefined : routeColorById.get(option.routeId)) ?? "#31556f";
    const pattern = graph.patterns.find((candidate) => candidate.patternId === option?.patternId);
    if (option === undefined || pattern === undefined) return { color };

    const boardingIndexes = pattern.stopIds
      .map((stopId, index) =>
        graph.placeIdByStopId.get(stopId) === step.boarding.transitPlaceId ? index : -1,
      )
      .filter((index) => index >= 0);
    const alightingIndexes = pattern.stopIds
      .map((stopId, index) =>
        graph.placeIdByStopId.get(stopId) === step.alighting.transitPlaceId ? index : -1,
      )
      .filter((index) => index >= 0);
    const range = boardingIndexes
      .flatMap((from) =>
        alightingIndexes.filter((to) => to > from).map((to) => ({ from, to, length: to - from })),
      )
      .sort((left, right) => left.length - right.length)[0];
    if (range === undefined) return { color };

    const boardingStop = graph.stopsById.get(pattern.stopIds[range.from]!);
    const alightingStop = graph.stopsById.get(pattern.stopIds[range.to]!);
    const boardingCoordinate =
      boardingStop === undefined ? undefined : placedCoordinate(boardingStop);
    const alightingCoordinate =
      alightingStop === undefined ? undefined : placedCoordinate(alightingStop);
    const endpoints = {
      color,
      ...(boardingCoordinate === undefined ? {} : { boardingCoordinate }),
      ...(alightingCoordinate === undefined ? {} : { alightingCoordinate }),
    };
    const geometry =
      option.geometryId === undefined ? undefined : geometryById.get(option.geometryId);
    if (
      boardingCoordinate === undefined ||
      alightingCoordinate === undefined ||
      geometry === undefined ||
      geometry.length < 2
    )
      return endpoints;
    const geometryRange = nearestCoordinateIndexes(geometry, boardingCoordinate)
      .flatMap((from) =>
        nearestCoordinateIndexes(geometry, alightingCoordinate)
          .filter((to) => to.index > from.index)
          .map((to) => ({
            from: from.index,
            to: to.index,
            distance: from.distance + to.distance,
            length: to.index - from.index,
          })),
      )
      .sort((left, right) => left.distance - right.distance || left.length - right.length)[0];
    if (geometryRange === undefined) return endpoints;
    const segment = simplifyGeometry(geometry.slice(geometryRange.from, geometryRange.to + 1));
    return segment.length < 2 ? endpoints : { ...endpoints, coordinates: segment };
  });

const straightLineWalkSegmentsFor = (graph: GuideGraph, alternative: GuideAlternative) => {
  const walks = [
    alternative.originWalk,
    ...alternative.transfers.flatMap((transfer) =>
      transfer.evidence._tag === "StraightLineWalk"
        ? [
            {
              from: transfer.leavePlace,
              to: transfer.boardNextPlace,
              distanceMeters: transfer.evidence.distanceMeters,
            },
          ]
        : [],
    ),
    alternative.destinationWalk,
  ].filter((walk): walk is NonNullable<typeof walk> => walk !== undefined);

  return walks.flatMap((walk) => {
    const fromStopId = walk.from.member?.stopId;
    const toStopId = walk.to.member?.stopId;
    const from = fromStopId === undefined ? undefined : graph.stopsById.get(fromStopId);
    const to = toStopId === undefined ? undefined : graph.stopsById.get(toStopId);
    const fromCoordinate = from === undefined ? undefined : placedCoordinate(from);
    const toCoordinate = to === undefined ? undefined : placedCoordinate(to);
    if (fromCoordinate === undefined || toCoordinate === undefined) return [];
    return [{ coordinates: [fromCoordinate, toCoordinate], distanceMeters: walk.distanceMeters }];
  });
};

const toPassengerAlternative = (
  alternative: GuideAlternative,
  index: number,
  all: ReadonlyArray<GuideAlternative>,
  graph: GuideGraph,
  geometryById: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>,
  routeColorById: ReadonlyMap<string, string>,
): PassengerGuideAlternative => {
  const instructions = projectInstructions(alternative);
  const stepGeometries = rideStepGeometriesFor(graph, geometryById, routeColorById, alternative);
  const rideSegments = stepGeometries.flatMap((geometry) =>
    geometry.coordinates === undefined
      ? []
      : [{ coordinates: geometry.coordinates, color: geometry.color }],
  );
  const straightLineWalkSegments = straightLineWalkSegmentsFor(graph, alternative);
  return {
    id: alternative.id,
    differenceSummary: differenceSummary(alternative, index, all),
    origin: alternative.origin,
    destination: alternative.destination,
    transferCount: alternative.metrics.transferCount,
    rideSteps: alternative.rideSteps.map((step, stepIndex) => {
      const instruction = instructions.rideSteps[stepIndex]!;
      const geometry = stepGeometries[stepIndex];
      return {
        summary: instruction.summary,
        lineBadges: [...instruction.lineBadges],
        linePhrase: formatLineList(instruction.lineBadges),
        directionSummaries: [...instruction.directionSummaries],
        boardingPlaceName: instruction.boardingPlaceName,
        alightingPlaceName: instruction.alightingPlaceName,
        ...(instruction.boardingMemberDetail === undefined
          ? {}
          : { boardingMemberDetail: instruction.boardingMemberDetail }),
        ...(instruction.alightingMemberDetail === undefined
          ? {}
          : { alightingMemberDetail: instruction.alightingMemberDetail }),
        intermediatePlaceNamesByOption: instruction.intermediatePlaceNamesByOption.map((entry) => ({
          line: entry.line,
          placeNames: [...entry.placeNames],
        })),
        lineOptions: step.lineOptions,
        boarding: step.boarding,
        alighting: step.alighting,
        ...(geometry === undefined ? {} : { lineColor: geometry.color }),
        ...(geometry?.boardingCoordinate === undefined
          ? {}
          : { boardingCoordinate: geometry.boardingCoordinate }),
        ...(geometry?.alightingCoordinate === undefined
          ? {}
          : { alightingCoordinate: geometry.alightingCoordinate }),
      };
    }),
    transfers: alternative.transfers.map((transfer, transferIndex) => {
      const instruction = instructions.transfers[transferIndex]!;
      return {
        summary: instruction.summary,
        leavePlaceName: instruction.leavePlaceName,
        boardNextPlaceName: instruction.boardNextPlaceName,
        nextLineBadges: [...instruction.nextLineBadges],
        ...(instruction.nextDirectionLabel === undefined
          ? {}
          : { nextDirectionLabel: instruction.nextDirectionLabel }),
        platformDetailKnown: instruction.platformDetailKnown,
        ...(instruction.straightLineWalkDistanceMeters === undefined
          ? {}
          : { straightLineWalkDistanceMeters: instruction.straightLineWalkDistanceMeters }),
        leavePlace: transfer.leavePlace,
        boardNextPlace: transfer.boardNextPlace,
        evidence: transfer.evidence,
      };
    }),
    metrics: alternative.metrics,
    rideGeometry: rideSegments.map((segment) => segment.coordinates),
    rideSegments,
    ...(alternative.originWalk === undefined ? {} : { originWalk: alternative.originWalk }),
    ...(alternative.destinationWalk === undefined
      ? {}
      : { destinationWalk: alternative.destinationWalk }),
    straightLineWalkSegments,
    alternative,
  };
};

export interface Interface {
  readonly versions: () => Effect.Effect<ArtifactVersionsResponse, never>;
  readonly searchPlaces: (
    input: unknown,
  ) => Effect.Effect<PlaceSearchResponse, InvalidRouteHelperQuery | PlaceDiscoveryFailure>;
  readonly nearbyTransit: (
    input: unknown,
  ) => Effect.Effect<NearbyTransitResponse, InvalidRouteHelperQuery | PlaceDiscoveryFailure>;
  readonly guide: (
    input: unknown,
  ) => Effect.Effect<
    RouteGuideResponse,
    InvalidRouteHelperQuery | RouteGuideError | PlaceDiscoveryFailure
  >;
}

export class Service extends Context.Service<Service, Interface>()("@transit/RouteHelperQuery") {}

export const make = Effect.fn("RouteHelperQuery.make")(function* () {
  const network = yield* ArtifactStore.Service;
  const places = yield* PlaceArtifactStore.Service;
  const discovery = yield* PassengerPlaceDiscovery.Service;
  const guideService = yield* RouteGuide.Service;
  const guideCache = yield* GuideResultCache.Service;
  const geometryById = new Map(
    network.geometry.geometries.map((geometry) => [geometry.id, geometry.coordinates]),
  );
  const routeColorById = new Map(
    network.snapshot.routes.map((route) => [
      route.id,
      route.color !== undefined && /^[0-9a-f]{6}$/i.test(route.color)
        ? `#${route.color}`
        : "#31556f",
    ]),
  );

  const coverage = (): CoverageDisclosure => ({
    mode: "bus-only",
    networkArtifactVersion: network.version,
    placesArtifactVersion: places.version,
    attribution: places.attribution,
    freshnessNote:
      "Data bus " +
      network.version +
      "; tempat penumpang " +
      places.version +
      ". Hanya TransJakarta bus, tanpa jadwal; sambungan jalan terbatas ditampilkan sebagai garis lurus.",
  });

  const versions = Effect.fn("RouteHelperQuery.versions")(() =>
    Effect.succeed({
      networkArtifactVersion: network.version,
      placesArtifactVersion: places.version,
      networkSnapshotChecksum: network.snapshotChecksum,
      networkGeometryChecksum: network.geometryChecksum,
      placesArtifactChecksum: places.artifactChecksum,
      coverage: coverage(),
    } satisfies ArtifactVersionsResponse),
  );

  const placeLocation = (placeId: string) => {
    const location = guideService.graph.placesById.get(placeId)?.representativeLocation;
    return location?._tag === "Placed" ? location : undefined;
  };

  /** Straight-line lower bound on riding between any origin and destination candidate. */
  const minimumStraightLineMeters = (
    origins: RouteGuideQuery["origins"],
    destinations: RouteGuideQuery["destinations"],
  ): number => {
    let minimum = Number.POSITIVE_INFINITY;
    for (const origin of origins) {
      const from = placeLocation(origin.transitPlaceId);
      if (from === undefined) continue;
      for (const destination of destinations) {
        const to = placeLocation(destination.transitPlaceId);
        if (to === undefined) continue;
        minimum = Math.min(minimum, haversineMeters(from, to));
      }
    }
    // Walking links may cover part of the gap without riding.
    return Number.isFinite(minimum) ? Math.max(0, minimum - 2 * 400) : 0;
  };

  const searchGuideCandidates = Effect.fn("RouteHelperQuery.searchGuideCandidates")(function* (
    origins: RouteGuideQuery["origins"],
    destinations: RouteGuideQuery["destinations"],
    transferCeiling: number,
    maximumAlternatives: number,
    policy: GuidePolicyType,
  ) {
    const guideAt = (
      maximumTransfers: number,
      deepening?: { readonly minimumTransfers: number; readonly maximumCost: number },
    ) =>
      guideService.guide({
        origins,
        destinations,
        maximumTransfers,
        maximumOriginCandidates: Math.min(12, origins.length),
        maximumDestinationCandidates: Math.min(12, destinations.length),
        maximumAlternatives,
        maximumExpandedStates: policy.searchStateBudget,
        policy,
        ...deepening,
      });
    const straightLine = minimumStraightLineMeters(origins, destinations);
    let result: RouteGuideResult | undefined;
    let foundAt: number | undefined;
    // One-transfer search already contains all direct paths, so starting at one
    // avoids rebuilding identical direct-search state on every normal request.
    for (
      let maximumTransfers = transferCeiling === 0 ? 0 : 1;
      maximumTransfers <= transferCeiling;
      maximumTransfers += 1
    ) {
      if (result?._tag === "GuidesFound") {
        // Continue only while an extra transfer could still undercut the best
        // strategy found so far.
        const costs = result.alternatives.map((alternative) =>
          guideCost(alternative.metrics, policy),
        );
        const best = Math.min(...costs);
        const deeperLowerBound = maximumTransfers * policy.transferPenaltyMeters + straightLine;
        if (
          !policy.deepenWhileCheaperPossible ||
          best <= deeperLowerBound ||
          maximumTransfers - (foundAt ?? maximumTransfers) > policy.maximumExtraTransferDepth
        )
          break;
        // The deeper pass reports only paths with the new transfer count and
        // prunes anything the selection below could not show: costlier than
        // the ratio cut, or, with a full list, costlier than every alternative
        // already shown (it would rank below all of them). Selecting over the
        // union equals selecting over one full deeper search, because the
        // shallow alternatives kept earlier are exactly those that could survive.
        const ratioCut = best * policy.maximumCostRatio + policy.maximumCostSlackMeters;
        const deeper = yield* guideAt(maximumTransfers, {
          minimumTransfers: maximumTransfers,
          maximumCost:
            costs.length >= maximumAlternatives ? Math.min(ratioCut, Math.max(...costs)) : ratioCut,
        }).pipe(Effect.catchTag("RouteGuide.GuideSearchExceeded", () => Effect.succeed(undefined)));
        if (deeper?._tag === "GuidesFound") {
          const [first, ...rest] = selectPassengerAlternatives(
            [...result.alternatives, ...deeper.alternatives],
            maximumAlternatives,
            policy,
          );
          if (first !== undefined)
            result = {
              _tag: "GuidesFound",
              alternatives: [first, ...rest],
              expandedStates: (result.expandedStates ?? 0) + (deeper.expandedStates ?? 0),
            };
        }
        continue;
      }
      result = yield* guideAt(maximumTransfers);
      if (result._tag === "GuidesFound") foundAt = maximumTransfers;
      if (result._tag === "InvalidCandidateSet") break;
    }
    if (result === undefined)
      return yield* Effect.die("Route-guide iterative search did not execute");
    return result;
  });

  const searchPlaces = Effect.fn("RouteHelperQuery.searchPlaces")(function* (input: unknown) {
    const decoded = yield* Schema.decodeUnknownEffect(PlaceSearchRequestSchema)(input).pipe(
      Effect.mapError(
        (error) =>
          new InvalidRouteHelperQuery({ reason: `Invalid place search: ${String(error)}` }),
      ),
    );
    if (decoded.artifactVersion !== undefined && decoded.artifactVersion !== places.version) {
      return {
        _tag: "NoMatch" as const,
        placesArtifactVersion: places.version,
        networkArtifactVersion: network.version,
        queryText: decoded.text,
      } satisfies PlaceSearchResponse;
    }
    const outcome = yield* discovery.search({
      text: decoded.text,
      limit: decoded.limit ?? 8,
      ...(decoded.biasCoordinate === undefined ? {} : { biasCoordinate: decoded.biasCoordinate }),
    });
    if (outcome._tag === "NoMatch") {
      return {
        _tag: "NoMatch" as const,
        placesArtifactVersion: places.version,
        networkArtifactVersion: network.version,
        queryText: outcome.queryText,
      } satisfies PlaceSearchResponse;
    }
    return {
      _tag: "Matches" as const,
      placesArtifactVersion: places.version,
      networkArtifactVersion: network.version,
      results: outcome.results,
    } satisfies PlaceSearchResponse;
  });

  const nearbyTransit = Effect.fn("RouteHelperQuery.nearbyTransit")(function* (input: unknown) {
    const decoded = yield* Schema.decodeUnknownEffect(NearbyTransitRequestSchema)(input).pipe(
      Effect.mapError(
        (error) =>
          new InvalidRouteHelperQuery({ reason: `Invalid nearby transit query: ${String(error)}` }),
      ),
    );
    if (decoded.artifactVersion !== undefined && decoded.artifactVersion !== places.version) {
      return yield* Effect.fail(
        new InvalidRouteHelperQuery({
          reason: `Stale places artifact ${decoded.artifactVersion}; current is ${places.version}`,
        }),
      );
    }
    const outcome = yield* discovery.nearbyTransit(
      {
        ...(decoded.placeId === undefined ? {} : { placeId: decoded.placeId }),
        ...(decoded.coordinate === undefined ? {} : { coordinate: decoded.coordinate }),
        ...(decoded.bounds === undefined ? {} : { bounds: decoded.bounds }),
        radiusMeters: decoded.radiusMeters ?? 800,
        maxCount: decoded.maxCount ?? 6,
      },
      guideService.graph.places,
    );
    if (outcome._tag === "NoneWithinCap") {
      return {
        _tag: "NoneWithinCap" as const,
        placesArtifactVersion: places.version,
        networkArtifactVersion: network.version,
        radiusMeters: outcome.radiusMeters,
        maxCount: outcome.maxCount,
      } satisfies NearbyTransitResponse;
    }
    return {
      _tag: "Choices" as const,
      placesArtifactVersion: places.version,
      networkArtifactVersion: network.version,
      choices: outcome.choices,
    } satisfies NearbyTransitResponse;
  });

  // Neighbours of a chosen stop depend only on the stop and three levers, and
  // the lookup scans every place, so cache it (bounded; oldest dropped first).
  const neighboursByChoice = new Map<string, RouteGuideQuery["origins"]>();
  const neighbouringCandidates = Effect.fn("RouteHelperQuery.neighbouringCandidates")(function* (
    exact: RouteGuideQuery["origins"],
    policy: GuidePolicyType,
  ) {
    const memoKey = `${exact.map((candidate) => candidate.transitPlaceId).join(",")}|${policy.selectedStopNeighborRadiusMeters}|${policy.selectedStopNeighborMaximum}|${policy.selectedStopNeighborPenaltyMeters}`;
    const remembered = neighboursByChoice.get(memoKey);
    if (remembered !== undefined) return remembered;
    const resolved = yield* resolveNeighbours(exact, policy);
    neighboursByChoice.set(memoKey, resolved);
    if (neighboursByChoice.size > 4_096)
      neighboursByChoice.delete(neighboursByChoice.keys().next().value!);
    return resolved;
  });

  const resolveNeighbours = Effect.fn("RouteHelperQuery.resolveNeighbours")(function* (
    exact: RouteGuideQuery["origins"],
    policy: GuidePolicyType,
  ) {
    const chosen = exact[0];
    const location = chosen === undefined ? undefined : placeLocation(chosen.transitPlaceId);
    if (
      chosen === undefined ||
      location === undefined ||
      policy.selectedStopNeighborRadiusMeters <= 0 ||
      policy.selectedStopNeighborMaximum <= 0
    )
      return exact;
    const outcome = yield* discovery
      .nearbyTransit(
        {
          coordinate: { latitude: location.latitude, longitude: location.longitude },
          radiusMeters: Math.max(50, policy.selectedStopNeighborRadiusMeters),
          maxCount: Math.min(12, policy.selectedStopNeighborMaximum + 1),
        },
        guideService.graph.places,
      )
      .pipe(Effect.catch(() => Effect.succeed(undefined)));
    if (outcome?._tag !== "Choices") return exact;
    const neighbours = outcome.choices
      .filter((choice) => choice.transitPlaceId !== chosen.transitPlaceId)
      .slice(0, policy.selectedStopNeighborMaximum)
      .map((choice) => ({
        transitPlaceId: choice.transitPlaceId,
        geographicDistanceMeters: Math.round(choice.geographicDistanceMeters),
        rankingPenaltyMeters: policy.selectedStopNeighborPenaltyMeters,
      }));
    return [...exact, ...neighbours];
  });

  const guide = Effect.fn("RouteHelperQuery.guide")(function* (input: unknown) {
    const decoded = yield* Schema.decodeUnknownEffect(RouteGuideRequestSchema)(input).pipe(
      Effect.mapError(
        (error) => new InvalidRouteHelperQuery({ reason: `Invalid route guide: ${String(error)}` }),
      ),
    );

    if (
      decoded.networkArtifactVersion !== network.version ||
      decoded.placesArtifactVersion !== places.version ||
      decoded.origin.artifactVersion !== places.version ||
      decoded.destination.artifactVersion !== places.version
    ) {
      return {
        _tag: "StaleSelection" as const,
        reason: "Artifact versions no longer match the loaded production set.",
        expectedNetworkArtifactVersion: network.version,
        expectedPlacesArtifactVersion: places.version,
        receivedNetworkArtifactVersion: decoded.networkArtifactVersion,
        receivedPlacesArtifactVersion: decoded.placesArtifactVersion,
      } satisfies RouteGuideResponse;
    }

    const origins = guideCandidatesFor(decoded.originCandidates);
    const destinations = guideCandidatesFor(decoded.destinationCandidates);
    const exactOrigins = exactGuideCandidateFor(decoded.origin);
    const exactDestinations = exactGuideCandidateFor(decoded.destination);
    // A selected transit place is an explicit passenger choice, not a geographic
    // hint. Never replace it with a nearby stop: that can change both the
    // boarding stop and the direction of travel without telling the passenger.
    const policy = withOverrides(deployedGuidePolicy, decoded.policy);
    // Nearby stops are added, never substituted: the chosen stop stays at
    // distance zero, and any walk to a neighbour is costed and shown.
    const routableOrigins =
      exactOrigins === undefined ? origins : yield* neighbouringCandidates(exactOrigins, policy);
    const routableDestinations =
      exactDestinations === undefined
        ? destinations
        : yield* neighbouringCandidates(exactDestinations, policy);
    const transferCeiling = decoded.maximumTransfers ?? 3;
    // Four distinct strategies are enough to compare without turning minor
    // route variants into a wall of near-duplicate cards.
    const maximumAlternatives = Math.min(decoded.maximumAlternatives ?? 4, 4);
    const searchOrigins = quantizedCandidates(
      routableOrigins,
      policy.candidateDistanceQuantumMeters,
    );
    const searchDestinations = quantizedCandidates(
      routableDestinations,
      policy.candidateDistanceQuantumMeters,
    );
    const cacheKey = GuideResultCache.cacheKeyFor({
      schema: 1,
      network: network.version,
      places: places.version,
      policy,
      transferCeiling,
      maximumAlternatives,
      origins: candidateKeyParts(searchOrigins),
      destinations: candidateKeyParts(searchDestinations),
    });
    const { value: cached, source } = yield* guideCache.getOrCompute(
      cacheKey,
      Effect.gen(function* () {
        const result = yield* searchGuideCandidates(
          searchOrigins,
          searchDestinations,
          transferCeiling,
          maximumAlternatives,
          policy,
        );
        if (result._tag !== "GuidesFound")
          return {
            _tag:
              result._tag === "NoTopologicalRoute" ? "NoTopologicalRoute" : "InvalidCandidateSet",
            reason: result.reason,
          } satisfies GuideResultCache.CachedGuide;
        const alternatives = distinctPassengerAlternatives(result.alternatives, policy);
        const [first, ...rest] = alternatives.map((alternative, index) =>
          toPassengerAlternative(
            alternative,
            index,
            alternatives,
            guideService.graph,
            geometryById,
            routeColorById,
          ),
        );
        return first === undefined
          ? ({
              _tag: "NoTopologicalRoute",
              reason: "No passenger-distinct guide alternatives",
            } satisfies GuideResultCache.CachedGuide)
          : ({
              _tag: "GuidesFound",
              alternatives: [first, ...rest],
            } satisfies GuideResultCache.CachedGuide);
      }),
    );
    yield* Effect.annotateCurrentSpan("guideCache", source);

    if (cached._tag === "GuidesFound") {
      const originDistances = distancesByPlace(routableOrigins);
      const destinationDistances = distancesByPlace(routableDestinations);
      return {
        _tag: "GuidesFound" as const,
        origin: decoded.origin,
        destination: decoded.destination,
        alternatives: cached.alternatives.map((alternative) =>
          withExactAccessDistances(alternative, originDistances, destinationDistances),
        ),
        coverage: coverage(),
      } satisfies RouteGuideResponse;
    }

    if (cached._tag === "NoTopologicalRoute") {
      return {
        _tag: "NoTopologicalRoute" as const,
        origin: decoded.origin,
        destination: decoded.destination,
        originCandidates: decoded.originCandidates,
        destinationCandidates: decoded.destinationCandidates,
        reason: cached.reason,
        coverage: coverage(),
      } satisfies RouteGuideResponse;
    }

    return {
      _tag: "InvalidCandidateSet" as const,
      origin: decoded.origin,
      destination: decoded.destination,
      reason: cached.reason,
      coverage: coverage(),
    } satisfies RouteGuideResponse;
  });

  return Service.of({ versions, searchPlaces, nearbyTransit, guide });
});

export const layer = Layer.effect(Service, make());

/** Build place discovery + route guide + query layers from loaded artifacts. */
export const composeHelperLayers = Effect.fn("RouteHelperQuery.composeHelperLayers")(function* (
  guideCacheOptions: GuideResultCache.Options = GuideResultCache.defaultOptions,
) {
  const network = yield* ArtifactStore.Service;
  const places = yield* PlaceArtifactStore.Service;
  if (places.networkArtifactVersion !== network.version) {
    return yield* Effect.fail(
      new IncompatibleArtifacts({
        reason: `Place artifact requires network ${places.networkArtifactVersion}; loaded ${network.version}`,
        networkArtifactVersion: network.version,
        requiredNetworkArtifactVersion: places.networkArtifactVersion,
      }),
    );
  }
  // Projection and guide graph re-decode NetworkSnapshot from wire JSON.
  const encodedSnapshot = yield* Schema.encodeUnknownEffect(NetworkSnapshot)(network.snapshot);
  const placeIndex = yield* TransitPlaceProjection.project({
    snapshot: encodedSnapshot,
    sourceArtifactVersion: network.version,
  });
  const discoveryLayer = PassengerPlaceDiscovery.layer({
    artifact: places.artifact,
    transitIndex: placeIndex,
  });
  // The route catalog is compiled against one network snapshot; applying it to
  // another would mislabel lines, so a mismatch disables category levers.
  const lineCatalog = yield* Schema.decodeUnknownEffect(GuideLineCatalog)(
    guideLineCatalogJson,
  ).pipe(
    Effect.map((catalog) =>
      catalog.networkSha256 === network.snapshotChecksum ? catalog : undefined,
    ),
    Effect.catch(() => Effect.succeed(undefined)),
  );
  if (lineCatalog === undefined)
    yield* Effect.logWarning(
      "Route catalog does not match the loaded network; line-category levers are disabled",
    );
  const guideLayer = RouteGuide.layer({
    snapshot: encodedSnapshot,
    sourceArtifactVersion: network.version,
    placeIndex,
    ...(lineCatalog === undefined ? {} : { lineCatalog }),
  });
  return layer.pipe(
    Layer.provide(discoveryLayer),
    Layer.provide(guideLayer),
    // Merged so operators and tests can read cache statistics.
    Layer.provideMerge(GuideResultCache.layer(guideCacheOptions)),
  );
});

export * as RouteHelperQuery from "./route-helper-query.js";
