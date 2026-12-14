/**
 * Opt-in route-guide recommendation evaluation (`npm run evaluate:route-guide`).
 *
 * Runs seeded random station pairs and known trips through the production
 * route-guide request path, then compares each recommendation with an
 * independent reference planner: a RAPTOR-style search that minimises bus
 * metres + a per-boarding penalty + weighted straight-line walking. Use it to
 * measure ranking changes and to tune `config/route-guide-policy.json`:
 *
 *   ROUTE_GUIDE_POLICY=path/to/overrides.json npm run evaluate:route-guide
 *
 * Writes `var/route-guide-evaluation/latest.json` and prints a summary.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { Effect, ManagedRuntime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { TransitPlaceProjection } from "../discovery/transit/index.js";
import { canAlight, canBoard, type GuideGraph } from "../route-guide/graph.js";
import { GuidePolicyOverrides, guideCost, withOverrides } from "../route-guide/guide-policy.js";
import { GuideLineCatalog } from "../route-guide/line-profile.js";
import { RouteGuide } from "../route-guide/index.js";
import { ApplicationRuntime } from "../runtime/application.js";
import type { PassengerGuideAlternative } from "../runtime/route-helper-contracts.js";
import { deployedGuidePolicy, RouteHelperQuery } from "../runtime/route-helper-query.js";

const evaluation = process.env["ROUTE_GUIDE_EVALUATE"] === "1" ? describe : describe.skip;

const REFERENCE_BOARDING_PENALTY_METERS = 2_500;
const REFERENCE_WALK_WEIGHT = 3;
const RANDOM_PAIRS = Number(process.env["ROUTE_GUIDE_EVALUATE_PAIRS"] ?? 300);

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

type Location = { readonly latitude: number; readonly longitude: number };

const haversine = (a: Location, b: Location) => {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const s =
    Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(s));
};

const placeLocation = (graph: GuideGraph, placeId: string): Location | undefined => {
  const location = graph.placesById.get(placeId)?.representativeLocation;
  return location?._tag === "Placed" ? location : undefined;
};

/** Reference planner: rounds over boardings, one linear scan of every pattern per round. */
const referencePlan = (graph: GuideGraph, originPlace: string, destinationPlace: string) => {
  type Arrival = { cost: number; rideMeters: number; lines: ReadonlyArray<string> };
  const destinationStops = graph.placesById.get(destinationPlace)?.memberStopIds ?? [];
  let arrivals = new Map<string, Arrival>();
  for (const stop of graph.placesById.get(originPlace)?.memberStopIds ?? [])
    arrivals.set(stop, { cost: 0, rideMeters: 0, lines: [] });
  let best: (Arrival & { boardings: number }) | undefined;
  for (let round = 1; round <= 4; round += 1) {
    const boardable = new Map<string, Arrival>();
    for (const [stop, arrival] of arrivals)
      for (const edge of graph.transferEdgesFrom.get(stop) ?? []) {
        const walk =
          edge.evidence._tag === "StraightLineWalk"
            ? edge.evidence.distanceMeters * REFERENCE_WALK_WEIGHT
            : 0;
        const cost = arrival.cost + walk;
        if ((boardable.get(edge.toStopId)?.cost ?? Infinity) > cost)
          boardable.set(edge.toStopId, { ...arrival, cost });
      }
    const next = new Map<string, Arrival>();
    for (const pattern of graph.patterns) {
      if (pattern.direction.authority === "Ambiguous") continue;
      let carry: { key: number; from: Arrival; cumulative: number } | undefined;
      const seen = new Set<string>();
      for (let sequence = 0; sequence < pattern.stopIds.length; sequence += 1) {
        const stop = pattern.stopIds[sequence]!;
        const cumulative = pattern.cumulativeDistanceMeters[sequence]!;
        if (carry !== undefined && canAlight(pattern, sequence)) {
          const cost = carry.key + cumulative;
          if ((next.get(stop)?.cost ?? Infinity) > cost)
            next.set(stop, {
              cost,
              rideMeters: carry.from.rideMeters + cumulative - carry.cumulative,
              lines: [...carry.from.lines, pattern.passengerLineName],
            });
        }
        const firstOccurrence = !seen.has(stop);
        seen.add(stop);
        const board = boardable.get(stop);
        if (board !== undefined && firstOccurrence && canBoard(pattern, sequence)) {
          const key = board.cost + REFERENCE_BOARDING_PENALTY_METERS - cumulative;
          if (carry === undefined || key < carry.key) carry = { key, from: board, cumulative };
        }
      }
    }
    for (const stop of destinationStops) {
      const arrival = next.get(stop);
      if (arrival !== undefined && (best === undefined || arrival.cost < best.cost))
        best = { ...arrival, boardings: round };
    }
    arrivals = next;
  }
  return best;
};

const referenceCost = (alternative: PassengerGuideAlternative) => {
  const walk = alternative.metrics.straightLineWalkDistanceMeters ?? 0;
  const connectors =
    (alternative.metrics.originCandidateDistanceMeters ?? 0) +
    (alternative.metrics.destinationCandidateDistanceMeters ?? 0);
  return (
    (alternative.metrics.journeyDistanceMeters ?? Number.NaN) -
    walk +
    (walk + connectors) * REFERENCE_WALK_WEIGHT +
    alternative.metrics.boardingCount * REFERENCE_BOARDING_PENALTY_METERS
  );
};

const describeAlternative = (alternative: PassengerGuideAlternative) =>
  alternative.rideSteps
    .map(
      (step) =>
        `${step.lineBadges.join("/")}[${step.boardingPlaceName}→${step.alightingPlaceName}]`,
    )
    .join(" > ");

const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const knownTrips: ReadonlyArray<readonly [string, string]> = [
  ["Blok M", "Kota"],
  ["Pulo Gadung", "Harmoni"],
  ["Kalideres", "Harmoni"],
  ["Kampung Melayu", "Ancol"],
  ["Ragunan", "Dukuh Atas"],
  ["Kampung Rambutan", "Kampung Melayu"],
  ["Pinang Ranti", "Pluit"],
  ["Tanjung Priok", "PGC"],
  ["Pulo Gebang", "Kampung Melayu"],
  ["Puri Beta 2", "Tegal Mampang"],
  ["Blok M", "Pulo Gadung"],
  ["Ragunan", "Harmoni"],
  ["Kalideres", "Blok M"],
  ["Lebak Bulus", "Kota"],
  ["Pluit", "Ragunan"],
  ["Sari Pan Pacific", "Pasar Baru Timur"],
  ["Danau Tmp Kalibata", "RS Bhakti Mulia"],
  ["Arsip Nasional RI 2", "Tosari 2"],
];

evaluation("route-guide recommendation evaluation", () => {
  it("compares production recommendations with a reference planner", async () => {
    const networkManifest = readJson("public/artifacts/active.json") as {
      version: string;
      snapshotUrl: string;
      geometryUrl: string;
    };
    const placesManifest = readJson("public/artifacts/places/active.json") as {
      artifactUrl: string;
    };
    const snapshotPath = path.resolve("public/artifacts", networkManifest.snapshotUrl);
    const networkBase = "https://evaluation.test/artifacts/";
    const networkManifestUrl = `${networkBase}active.json`;
    const placesManifestUrl = `${networkBase}places/active.json`;
    const fileByUrl = new Map<string, string>([
      [networkManifestUrl, "public/artifacts/active.json"],
      [new URL(networkManifest.snapshotUrl, networkManifestUrl).href, snapshotPath],
      [
        new URL(networkManifest.geometryUrl, networkManifestUrl).href,
        path.resolve("public/artifacts", networkManifest.geometryUrl),
      ],
      [placesManifestUrl, "public/artifacts/places/active.json"],
      [
        new URL(placesManifest.artifactUrl, placesManifestUrl).href,
        path.resolve("public/artifacts/places", placesManifest.artifactUrl),
      ],
    ]);
    const fetchFile: typeof globalThis.fetch = async (input) => {
      const file = fileByUrl.get(String(input));
      return file === undefined
        ? new Response("not found", { status: 404 })
        : new Response(readFileSync(file));
    };
    const policyFile = process.env["ROUTE_GUIDE_POLICY"];
    const policy =
      policyFile === undefined
        ? undefined
        : Schema.decodeUnknownSync(GuidePolicyOverrides)(readJson(policyFile));
    const effectivePolicy = withOverrides(deployedGuidePolicy, policy);

    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: fetchFile,
      }),
    );
    const query = await runtime.runPromise(RouteHelperQuery.Service);
    const versions = await runtime.runPromise(query.versions());

    // A separate graph for sampling and the reference planner.
    const snapshot = readJson(snapshotPath);
    const catalogFile = readdirCatalog();
    const graph = await Effect.runPromise(
      Effect.gen(function* () {
        const placeIndex = yield* TransitPlaceProjection.project({
          snapshot,
          sourceArtifactVersion: networkManifest.version,
        });
        const service = yield* RouteGuide.make({
          snapshot,
          sourceArtifactVersion: networkManifest.version,
          placeIndex,
          ...(catalogFile === undefined
            ? {}
            : { lineCatalog: Schema.decodeUnknownSync(GuideLineCatalog)(readJson(catalogFile)) }),
        });
        return service.graph;
      }),
    );

    const byName = (name: string) =>
      [...graph.placesById.values()]
        .filter((place) => place.primaryName.toLowerCase() === name.toLowerCase())
        .sort((left, right) => right.servedRouteIds.length - left.servedRouteIds.length)[0];

    const pairs: Array<{ origin: string; destination: string; known: boolean }> = [];
    for (const [origin, destination] of knownTrips) {
      const from = byName(origin);
      const to = byName(destination);
      if (from !== undefined && to !== undefined)
        pairs.push({ origin: from.id, destination: to.id, known: true });
    }
    const eligible = [...graph.placesById.values()].filter(
      (place) => place.representativeLocation._tag === "Placed" && place.servedRouteIds.length >= 2,
    );
    const random = seededRandom(20260927);
    while (pairs.filter((pair) => !pair.known).length < RANDOM_PAIRS) {
      const from = eligible[Math.floor(random() * eligible.length)]!;
      const to = eligible[Math.floor(random() * eligible.length)]!;
      if (from.id === to.id) continue;
      const kilometres =
        haversine(placeLocation(graph, from.id)!, placeLocation(graph, to.id)!) / 1000;
      if (kilometres < 2 || kilometres > 30) continue;
      pairs.push({ origin: from.id, destination: to.id, known: false });
    }

    const selected = (placeId: string) => {
      const place = graph.placesById.get(placeId)!;
      const location = placeLocation(graph, placeId);
      return {
        placeId: `place:transit-ref:${placeId}`,
        displayLabel: place.primaryName,
        resultKind: "TransitPlace" as const,
        artifactVersion: versions.placesArtifactVersion,
        transitPlaceId: placeId,
        ...(location === undefined
          ? {}
          : { coordinate: { latitude: location.latitude, longitude: location.longitude } }),
      };
    };

    const rows = [];
    const guideFor = (pair: { origin: string; destination: string }) =>
      runtime.runPromise(
        query
          .guide({
            origin: selected(pair.origin),
            destination: selected(pair.destination),
            originCandidates: [
              { transitPlaceId: pair.origin, primaryName: "origin", geographicDistanceMeters: 0 },
            ],
            destinationCandidates: [
              {
                transitPlaceId: pair.destination,
                primaryName: "destination",
                geographicDistanceMeters: 0,
              },
            ],
            networkArtifactVersion: versions.networkArtifactVersion,
            placesArtifactVersion: versions.placesArtifactVersion,
            maximumTransfers: 3,
            maximumAlternatives: 4,
            ...(policy === undefined ? {} : { policy }),
          })
          .pipe(
            Effect.catch((error) =>
              Effect.succeed({ _tag: "Error" as const, reason: String(error) }),
            ),
          ),
      );

    for (const pair of pairs) {
      const started = performance.now();
      const response = await guideFor(pair);
      const milliseconds = performance.now() - started;
      const alternatives = response._tag === "GuidesFound" ? response.alternatives : [];
      const top = alternatives[0];
      const reference = referencePlan(graph, pair.origin, pair.destination);
      const straightMeters = haversine(
        placeLocation(graph, pair.origin)!,
        placeLocation(graph, pair.destination)!,
      );
      const boardingNames = (alternative: PassengerGuideAlternative) =>
        alternative.rideSteps.flatMap((step) =>
          step.lineOptions
            .filter((option) =>
              option.directionLabel.toLowerCase().includes(step.boardingPlaceName.toLowerCase()),
            )
            .map(
              (option) =>
                `${option.passengerLineName} arah ${option.directionLabel} @ ${step.boardingPlaceName}`,
            ),
        );
      rows.push({
        label: `${graph.placesById.get(pair.origin)!.primaryName} → ${graph.placesById.get(pair.destination)!.primaryName}`,
        known: pair.known,
        status: response._tag,
        milliseconds: Math.round(milliseconds),
        straightMeters: Math.round(straightMeters),
        top:
          top === undefined
            ? undefined
            : {
                text: describeAlternative(top),
                transfers: top.transferCount,
                journeyMeters: top.metrics.journeyDistanceMeters,
                referenceCost: Math.round(referenceCost(top)),
                cost: Math.round(guideCost(top.metrics, effectivePolicy)),
                lineRouteIds: top.rideSteps.flatMap((step) =>
                  step.lineOptions.map((option) => option.routeId),
                ),
                selfNamingDirections: boardingNames(top),
              },
        alternatives: alternatives.map((alternative) => ({
          text: describeAlternative(alternative),
          transfers: alternative.transferCount,
          referenceCost: Math.round(referenceCost(alternative)),
          cost: Math.round(guideCost(alternative.metrics, effectivePolicy)),
        })),
        reference:
          reference === undefined
            ? undefined
            : {
                lines: reference.lines,
                boardings: reference.boardings,
                rideMeters: Math.round(reference.rideMeters),
                cost: Math.round(reference.cost),
              },
      });
    }
    // Repeat the sampled trips: the second pass measures the result-cache hit path.
    const cachedLatencies: Array<number> = [];
    for (const pair of pairs.filter((entry) => !entry.known)) {
      const started = performance.now();
      await guideFor(pair);
      cachedLatencies.push(performance.now() - started);
    }
    await runtime.dispose();

    const sampled = rows.filter((row) => !row.known);
    const found = sampled.filter((row) => row.top !== undefined);
    const sorted = (values: ReadonlyArray<number>) =>
      [...values].sort((left, right) => left - right);
    const quantile = (values: ReadonlyArray<number>, q: number) =>
      sorted(values)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? Number.NaN;
    const detours = found
      .filter((row) => row.top!.journeyMeters !== undefined)
      .map((row) => row.top!.journeyMeters! / row.straightMeters);
    const gaps = found
      .filter((row) => row.reference !== undefined)
      .map((row) => row.top!.referenceCost - row.reference!.cost);
    const latencies = sampled.map((row) => row.milliseconds);
    const summary = {
      pairs: sampled.length,
      noRoute: sampled.length - found.length,
      errors: sampled.filter((row) => row.status === "Error").length,
      latencyMs: {
        p50: quantile(latencies, 0.5),
        p95: quantile(latencies, 0.95),
        max: Math.max(...latencies),
      },
      cachedLatencyMs: {
        p50: Number(quantile(cachedLatencies, 0.5).toFixed(2)),
        p95: Number(quantile(cachedLatencies, 0.95).toFixed(2)),
        max: Number(Math.max(...cachedLatencies).toFixed(2)),
      },
      detourRatio: {
        p50: quantile(detours, 0.5),
        p90: quantile(detours, 0.9),
        max: Math.max(...detours),
      },
      detourOver2_5: detours.filter((ratio) => ratio > 2.5).length,
      worseThanReference: {
        over3km: gaps.filter((gap) => gap > 3_000).length,
        over8km: gaps.filter((gap) => gap > 8_000).length,
        over15km: gaps.filter((gap) => gap > 15_000).length,
      },
      muchBetterOptionRankedLower: found.filter((row) =>
        row.alternatives
          .slice(1)
          .some((alternative) => alternative.referenceCost < row.top!.referenceCost - 8_000),
      ).length,
      selfNamingDirectionLabels: found.filter((row) => row.top!.selfNamingDirections.length > 0)
        .length,
      transfers: Object.fromEntries(
        [0, 1, 2, 3].map((count) => [
          count,
          found.filter((row) => row.top!.transfers === count).length,
        ]),
      ),
    };
    mkdirSync("var/route-guide-evaluation", { recursive: true });
    writeFileSync(
      "var/route-guide-evaluation/latest.json",
      JSON.stringify(
        { generatedAt: new Date().toISOString(), policy: policy ?? null, summary, rows },
        null,
        1,
      ),
    );
    console.log(JSON.stringify(summary, null, 2));
    expect(summary.errors).toBe(0);
  }, 1_200_000);
});

/** The compact route catalog projection, when built. */
function readdirCatalog(): string | undefined {
  const file = "public/artifacts/route-catalog/transjakarta-20260630-v2-catalog-v1.guide.json";
  try {
    readFileSync(file);
    return file;
  } catch {
    return undefined;
  }
}
