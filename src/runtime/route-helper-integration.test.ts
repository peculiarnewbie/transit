import { readFileSync } from "node:fs";

import { Effect, ManagedRuntime } from "effect";
import { describe, expect, it } from "vitest";

import { ApplicationRuntime } from "./application.js";
import { GuideResultCache } from "./guide-result-cache.js";
import { RouteHelperQuery } from "./route-helper-query.js";

const networkBase = "https://transit.test/artifacts/";
const placesBase = "https://transit.test/artifacts/places/";
const networkManifestUrl = `${networkBase}active.json`;
const placesManifestUrl = `${placesBase}active.json`;

const networkManifest = readFileSync("public/artifacts/active.json", "utf8");
const networkSnapshot = readFileSync(
  "public/artifacts/bus-transjakarta-20260630-v2.network.json",
  "utf8",
);
const networkGeometry = readFileSync(
  "public/artifacts/bus-transjakarta-20260630-v2.network.geometry.json",
  "utf8",
);
const placesManifest = readFileSync("public/artifacts/places/active.json", "utf8");
const placesArtifact = readFileSync(
  "public/artifacts/places/places-jabodetabek-20260718-v1.json",
  "utf8",
);

const productionFetch: typeof globalThis.fetch = async (input) => {
  const url = String(input);
  if (url === networkManifestUrl) return new Response(networkManifest);
  if (url.endsWith("bus-transjakarta-20260630-v2.network.json"))
    return new Response(networkSnapshot);
  if (url.endsWith("bus-transjakarta-20260630-v2.network.geometry.json"))
    return new Response(networkGeometry);
  if (url === placesManifestUrl) return new Response(placesManifest);
  if (url.endsWith("places-jabodetabek-20260718-v1.json")) return new Response(placesArtifact);
  return new Response(`missing ${url}`, { status: 404 });
};

describe("route-helper production composition", () => {
  it("loads production artifacts and rejects fixture place versions in production layer", async () => {
    const loaded: Array<string> = [];
    const countedFetch: typeof fetch = async (input, init) => {
      loaded.push(String(input));
      return productionFetch(input, init);
    };
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: countedFetch,
      }),
    );
    const versions = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        return yield* query.versions();
      }),
    );
    expect(versions.networkArtifactVersion).toBe("bus-transjakarta-20260630-v2");
    expect(versions.placesArtifactVersion).toBe("places-jabodetabek-20260718-v1");
    expect(versions.coverage.mode).toBe("bus-only");
    expect(versions.placesArtifactVersion).not.toMatch(/fixture|demo/);
    expect(versions.networkSnapshotChecksum).toBe(
      "2a1c634db6791f68b611d1bb895f676a8612690b456aa97d550f51c12fa5801d",
    );
    expect(versions.placesArtifactChecksum).toBe(
      "1ef43a076ad143b3efb6e172afb54e615279d40cb45a5476adc6f525912ce007",
    );
    expect(loaded).toHaveLength(5);
    expect(new Set(loaded).size).toBe(5);
    await runtime.dispose();
  }, 120_000);

  it("fails composition when the place artifact targets another network version", async () => {
    const incompatibleFetch: typeof globalThis.fetch = async (input) => {
      if (String(input) === placesManifestUrl) {
        return new Response(
          JSON.stringify({
            ...JSON.parse(placesManifest),
            networkArtifactVersion: "bus-incompatible",
          }),
        );
      }
      return productionFetch(input);
    };
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: incompatibleFetch,
      }),
    );
    await expect(runtime.runPromise(RouteHelperQuery.Service)).rejects.toMatchObject({
      reason: expect.stringContaining("bus-incompatible"),
    });
    await runtime.dispose();
  }, 120_000);

  it("searches places and guides without timetable fields", async () => {
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: productionFetch,
      }),
    );

    const placeResult = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        return yield* query.searchPlaces({ text: "Bundaran", limit: 5 });
      }),
    );
    expect(placeResult._tag === "Matches" || placeResult._tag === "NoMatch").toBe(true);

    if (placeResult._tag === "Matches" && placeResult.results.length > 0) {
      const first = placeResult.results[0]!;
      const transitId = first.transitPlaceId;
      if (transitId !== undefined) {
        const guide = await runtime.runPromise(
          Effect.gen(function* () {
            const query = yield* RouteHelperQuery.Service;
            return yield* query.guide({
              origin: {
                placeId: first.placeId,
                displayLabel: first.displayLabel,
                resultKind: first.resultKind,
                artifactVersion: placeResult.placesArtifactVersion,
                transitPlaceId: transitId,
              },
              destination: {
                placeId: first.placeId,
                displayLabel: first.displayLabel,
                resultKind: first.resultKind,
                artifactVersion: placeResult.placesArtifactVersion,
                transitPlaceId: transitId,
              },
              originCandidates: [{ transitPlaceId: transitId, primaryName: first.displayLabel }],
              destinationCandidates: [
                { transitPlaceId: transitId, primaryName: first.displayLabel },
              ],
              networkArtifactVersion: placeResult.networkArtifactVersion,
              placesArtifactVersion: placeResult.placesArtifactVersion,
            });
          }),
        );
        expect([
          "GuidesFound",
          "NoTopologicalRoute",
          "InvalidCandidateSet",
          "StaleSelection",
        ]).toContain(guide._tag);
        const serialized = JSON.stringify(guide);
        expect(serialized).not.toMatch(
          /"departureSeconds"|"arrivalSeconds"|"walkMinutes"|"fare"|"waitMinutes"/,
        );
        if (guide._tag === "GuidesFound") {
          for (const alternative of guide.alternatives) {
            for (const step of alternative.rideSteps) {
              expect(step.lineOptions.length).toBeGreaterThan(0);
              expect(step.linePhrase.length).toBeGreaterThan(0);
            }
          }
        }
      }
    }

    await runtime.dispose();
  }, 120_000);

  it("returns StaleSelection when client artifact versions drift", async () => {
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: productionFetch,
      }),
    );
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        const request = {
          origin: {
            placeId: "place:x",
            displayLabel: "X",
            resultKind: "Area",
            artifactVersion: "places-old",
          },
          destination: {
            placeId: "place:y",
            displayLabel: "Y",
            resultKind: "Area",
            artifactVersion: "places-old",
          },
          originCandidates: [{ transitPlaceId: "tp:missing", primaryName: "X" }],
          destinationCandidates: [{ transitPlaceId: "tp:missing-2", primaryName: "Y" }],
          networkArtifactVersion: "bus-old",
          placesArtifactVersion: "places-old",
        };
        const stale = yield* query.guide(request);
        const current = yield* query.versions();
        const relabeled = yield* query.guide({
          ...request,
          networkArtifactVersion: current.networkArtifactVersion,
          placesArtifactVersion: current.placesArtifactVersion,
        });
        expect(relabeled._tag).toBe("StaleSelection");
        return stale;
      }),
    );
    expect(result._tag).toBe("StaleSelection");
    await runtime.dispose();
  }, 120_000);

  it("keeps an exact Grogol selection from silently switching to Grogol Reformasi", async () => {
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: productionFetch,
      }),
    );
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        const originSearch = yield* query.searchPlaces({ text: "Grogol", limit: 8 });
        const destinationSearch = yield* query.searchPlaces({ text: "Semanggi", limit: 8 });
        if (originSearch._tag !== "Matches" || destinationSearch._tag !== "Matches")
          return yield* Effect.die("Expected production Grogol and Semanggi matches");
        const origin = originSearch.results[0]!;
        const destination = destinationSearch.results[0]!;
        const originNearby = yield* query.nearbyTransit({
          placeId: origin.placeId,
          coordinate: origin.representativeLocation,
          radiusMeters: 800,
          maxCount: 6,
        });
        const destinationNearby = yield* query.nearbyTransit({
          placeId: destination.placeId,
          coordinate: destination.representativeLocation,
          radiusMeters: 800,
          maxCount: 6,
        });
        if (originNearby._tag !== "Choices" || destinationNearby._tag !== "Choices")
          return yield* Effect.die("Expected nearby production choices");
        const selected = (place: typeof origin) => ({
          placeId: place.placeId,
          displayLabel: place.displayLabel,
          resultKind: place.resultKind,
          artifactVersion: originSearch.placesArtifactVersion,
          ...(place.transitPlaceId === undefined ? {} : { transitPlaceId: place.transitPlaceId }),
          ...(place.representativeLocation._tag === "Placed"
            ? {
                coordinate: {
                  latitude: place.representativeLocation.latitude,
                  longitude: place.representativeLocation.longitude,
                },
              }
            : {}),
        });
        const candidates = (choices: typeof originNearby.choices) =>
          choices.map((choice) => ({
            transitPlaceId: choice.transitPlaceId,
            primaryName: choice.primaryName,
            geographicDistanceMeters: choice.geographicDistanceMeters,
          }));
        const forward = yield* query.guide({
          origin: selected(origin),
          destination: selected(destination),
          originCandidates: candidates(originNearby.choices),
          destinationCandidates: candidates(destinationNearby.choices),
          networkArtifactVersion: originSearch.networkArtifactVersion,
          placesArtifactVersion: originSearch.placesArtifactVersion,
          maximumTransfers: 3,
          maximumAlternatives: 6,
        });
        const reverse = yield* query.guide({
          origin: selected(destination),
          destination: selected(origin),
          originCandidates: candidates(destinationNearby.choices),
          destinationCandidates: candidates(originNearby.choices),
          networkArtifactVersion: originSearch.networkArtifactVersion,
          placesArtifactVersion: originSearch.placesArtifactVersion,
          maximumTransfers: 3,
          maximumAlternatives: 6,
        });
        return { forward, reverse };
      }),
    );

    expect(result.forward._tag).toBe("GuidesFound");
    if (result.forward._tag === "GuidesFound") {
      const first = result.forward.alternatives[0]!;
      expect(first.origin.placeName).toBe("Grogol");
      expect(first.destination.placeName).toBe("Semanggi");
      expect(first.metrics.originCandidateDistanceMeters).toBe(0);
      // Neighbouring stops may be offered, but never silently: any other
      // boarding or alighting place carries a disclosed connector distance.
      for (const alternative of result.forward.alternatives) {
        if (alternative.origin.placeName !== "Grogol")
          expect(alternative.metrics.originCandidateDistanceMeters).toBeGreaterThan(0);
        if (alternative.destination.placeName !== "Semanggi")
          expect(alternative.metrics.destinationCandidateDistanceMeters).toBeGreaterThan(0);
      }
      expect(first.rideGeometry.length).toBeGreaterThan(0);
      expect(first.rideSegments.length).toBeGreaterThan(0);
      expect(first.rideSegments[0]?.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(result.reverse._tag).toBe("GuidesFound");
    if (result.reverse._tag === "GuidesFound") {
      const first = result.reverse.alternatives[0]!;
      expect(first.origin.placeName).toBe("Semanggi");
      expect(first.destination.placeName).toBe("Grogol");
      expect(first.metrics.destinationCandidateDistanceMeters).toBe(0);
    }
    await runtime.dispose();
  }, 120_000);

  it("keeps exact stops and ranks the shorter Grogol bus path first", async () => {
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: productionFetch,
      }),
    );
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        return yield* query.guide({
          origin: {
            placeId: "place:transit-ref:place:source:gtfs:transjakarta:stop:H00071P",
            displayLabel: "Grogol Reformasi",
            resultKind: "TransitPlace",
            artifactVersion: "places-jabodetabek-20260718-v1",
            transitPlaceId: "place:source:gtfs:transjakarta:stop:H00071P",
          },
          destination: {
            placeId: "place:transit-ref:place:source:gtfs:transjakarta:stop:H00014P",
            displayLabel: "Blok M",
            resultKind: "TransitPlace",
            artifactVersion: "places-jabodetabek-20260718-v1",
            transitPlaceId: "place:source:gtfs:transjakarta:stop:H00014P",
          },
          originCandidates: [
            {
              transitPlaceId: "place:source:gtfs:transjakarta:stop:H00071P",
              primaryName: "Grogol Reformasi",
              geographicDistanceMeters: 0,
            },
            {
              transitPlaceId: "place:standalone:gtfs:transjakarta:stop:B05843P",
              primaryName: "Univ. Trisakti",
              geographicDistanceMeters: 169,
            },
          ],
          destinationCandidates: [
            {
              transitPlaceId: "place:source:gtfs:transjakarta:stop:H00014P",
              primaryName: "Blok M",
              geographicDistanceMeters: 0,
            },
          ],
          networkArtifactVersion: "bus-transjakarta-20260630-v2",
          placesArtifactVersion: "places-jabodetabek-20260718-v1",
          maximumTransfers: 3,
          maximumAlternatives: 6,
        });
      }),
    );

    expect(result._tag).toBe("GuidesFound");
    if (result._tag === "GuidesFound") {
      for (const alternative of result.alternatives) {
        if (alternative.origin.placeName !== "Grogol Reformasi")
          expect(alternative.metrics.originCandidateDistanceMeters).toBeGreaterThan(0);
        if (alternative.destination.placeName !== "Blok M")
          expect(alternative.metrics.destinationCandidateDistanceMeters).toBeGreaterThan(0);
      }
      const first = result.alternatives[0]!;
      expect(first.origin.placeName).toBe("Grogol Reformasi");
      expect(first.destination.placeName).toBe("Blok M");
      expect(first.transferCount).toBe(1);
      expect(first.rideSteps).toHaveLength(2);
      expect(first.rideSteps[0]?.lineBadges).toEqual(["3F"]);
      // 3F > 1 via Senayan and 3F > SH2 walking into Blok M Jalur 6 cost within
      // ~50 m of each other; either may lead, but corridor 1 must be offered.
      expect(
        result.alternatives.some(
          (alternative) =>
            alternative.rideSteps[0]?.lineBadges.includes("3F") &&
            alternative.rideSteps[1]?.lineBadges.includes("1"),
        ),
      ).toBe(true);
      expect(first.metrics.journeyDistanceMeters).toBeGreaterThan(0);
      const passengerJourneys = result.alternatives.map((alternative) =>
        JSON.stringify(
          alternative.rideSteps.map((step) => ({
            lines: [...step.lineBadges].sort(),
            directions: [...step.directionSummaries].sort(),
          })),
        ),
      );
      expect(new Set(passengerJourneys).size).toBe(passengerJourneys.length);
    }
    await runtime.dispose();
  }, 120_000);

  it("keeps Polda Metro Jaya to Blok M alternatives passenger-distinct", async () => {
    const runtime = ManagedRuntime.make(
      ApplicationRuntime.helperLayerWith({
        networkManifestUrl,
        placesManifestUrl,
        fetch: productionFetch,
      }),
    );
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const query = yield* RouteHelperQuery.Service;
        return yield* query.guide({
          origin: {
            placeId: "place:transit-ref:place:source:gtfs:transjakarta:stop:H00176P",
            displayLabel: "Polda Metro Jaya",
            resultKind: "TransitPlace",
            artifactVersion: "places-jabodetabek-20260718-v1",
            transitPlaceId: "place:source:gtfs:transjakarta:stop:H00176P",
          },
          destination: {
            placeId: "place:transit-ref:place:source:gtfs:transjakarta:stop:H00014P",
            displayLabel: "Blok M",
            resultKind: "TransitPlace",
            artifactVersion: "places-jabodetabek-20260718-v1",
            transitPlaceId: "place:source:gtfs:transjakarta:stop:H00014P",
          },
          originCandidates: [
            {
              transitPlaceId: "place:source:gtfs:transjakarta:stop:H00176P",
              primaryName: "Polda Metro Jaya",
              geographicDistanceMeters: 0,
            },
          ],
          destinationCandidates: [
            {
              transitPlaceId: "place:source:gtfs:transjakarta:stop:H00014P",
              primaryName: "Blok M",
              geographicDistanceMeters: 0,
            },
          ],
          networkArtifactVersion: "bus-transjakarta-20260630-v2",
          placesArtifactVersion: "places-jabodetabek-20260718-v1",
          maximumTransfers: 3,
          maximumAlternatives: 6,
        });
      }),
    );

    expect(result._tag).toBe("GuidesFound");
    if (result._tag === "GuidesFound") {
      expect(result.alternatives[0]?.rideSteps).toHaveLength(1);
      expect(result.alternatives[0]?.rideSteps[0]?.lineBadges).toEqual(["1"]);
      expect(result.alternatives[0]?.rideSteps[0]?.boardingPlaceName).toBe("Polda Metro Jaya");
      expect(result.alternatives[0]?.rideSteps[0]?.alightingPlaceName).toBe("Blok M");
      const passengerJourneys = result.alternatives.map((alternative) =>
        JSON.stringify(
          alternative.rideSteps.map((step) => ({
            lines: [...step.lineBadges].sort(),
            directions: [...step.directionSummaries].sort(),
          })),
        ),
      );
      expect(new Set(passengerJourneys).size).toBe(passengerJourneys.length);
    }
    await runtime.dispose();
  }, 120_000);

  describe("recommendation regressions", () => {
    // Trips where the former lexicographic ranking or labels misled passengers.
    const guideBetween = (originName: string, destinationName: string) => {
      const runtime = ManagedRuntime.make(
        ApplicationRuntime.helperLayerWith({
          networkManifestUrl,
          placesManifestUrl,
          fetch: productionFetch,
        }),
      );
      return runtime
        .runPromise(
          Effect.gen(function* () {
            const query = yield* RouteHelperQuery.Service;
            const transitPlace = function* (name: string) {
              const search = yield* query.searchPlaces({ text: name, limit: 10 });
              const place =
                search._tag === "Matches"
                  ? search.results.find(
                      (result) =>
                        result.resultKind === "TransitPlace" &&
                        result.displayLabel.toLowerCase() === name.toLowerCase(),
                    )
                  : undefined;
              if (place?.transitPlaceId === undefined)
                return yield* Effect.die(`No transit place named ${name}`);
              return {
                selected: {
                  placeId: place.placeId,
                  displayLabel: place.displayLabel,
                  resultKind: place.resultKind,
                  artifactVersion: search.placesArtifactVersion,
                  transitPlaceId: place.transitPlaceId,
                },
                candidate: {
                  transitPlaceId: place.transitPlaceId,
                  primaryName: place.displayLabel,
                  geographicDistanceMeters: 0,
                },
                versions: search,
              };
            };
            const origin = yield* transitPlace(originName);
            const destination = yield* transitPlace(destinationName);
            return yield* query.guide({
              origin: origin.selected,
              destination: destination.selected,
              originCandidates: [origin.candidate],
              destinationCandidates: [destination.candidate],
              networkArtifactVersion: origin.versions.networkArtifactVersion,
              placesArtifactVersion: origin.versions.placesArtifactVersion,
              maximumTransfers: 3,
              maximumAlternatives: 4,
            });
          }),
        )
        .finally(() => runtime.dispose());
    };
    const directionLabelsNamingBoardingPlace = (
      alternatives: ReadonlyArray<{
        readonly rideSteps: ReadonlyArray<{
          readonly boardingPlaceName: string;
          readonly lineOptions: ReadonlyArray<{ readonly directionLabel: string }>;
        }>;
      }>,
    ) =>
      alternatives.flatMap((alternative) =>
        alternative.rideSteps.flatMap((step) =>
          step.lineOptions
            .map((option) => option.directionLabel)
            .filter((label) => label.toLowerCase().includes(step.boardingPlaceName.toLowerCase())),
        ),
      );

    it("rides corridor 1 directly from Blok M towards Kota", async () => {
      const result = await guideBetween("Blok M", "Kota");
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const top = result.alternatives[0]!;
      expect(top.transferCount).toBe(0);
      expect(top.rideSteps[0]?.lineBadges).toContain("1");
    }, 120_000);

    it("does not detour 17 km for a 3 km trip to avoid a road crossing", async () => {
      const result = await guideBetween("Sari Pan Pacific", "Pasar Baru Timur");
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(result.alternatives[0]!.metrics.journeyDistanceMeters).toBeLessThan(6_000);
      expect(directionLabelsNamingBoardingPlace(result.alternatives)).toEqual([]);
    }, 120_000);

    it("does not recommend a 50 km ride for an 8 km trip", async () => {
      const result = await guideBetween("Danau Tmp Kalibata", "RS Bhakti Mulia");
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(result.alternatives[0]!.metrics.journeyDistanceMeters).toBeLessThan(20_000);
    }, 120_000);

    it("labels out-and-back lines by the end ahead of the passenger", async () => {
      const result = await guideBetween("Ragunan", "Harmoni");
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(directionLabelsNamingBoardingPlace(result.alternatives)).toEqual([]);
    }, 120_000);
  });

  describe("result caching", () => {
    it("serves repeated and nearby-pin trips from cache with exact distances", async () => {
      const runtime = ManagedRuntime.make(
        ApplicationRuntime.helperLayerWith({
          networkManifestUrl,
          placesManifestUrl,
          fetch: productionFetch,
        }),
      );
      const outcome = await runtime
        .runPromise(
          Effect.gen(function* () {
            const query = yield* RouteHelperQuery.Service;
            const cache = yield* GuideResultCache.Service;
            const versions = yield* query.versions();
            const kota = yield* query.searchPlaces({ text: "Kota", limit: 10 });
            const destination =
              kota._tag === "Matches"
                ? kota.results.find(
                    (result) =>
                      result.resultKind === "TransitPlace" && result.displayLabel === "Kota",
                  )
                : undefined;
            if (destination?.transitPlaceId === undefined)
              return yield* Effect.die("No transit place named Kota");
            const coordinate = { latitude: -6.2436, longitude: 106.8007 };
            const nearby = yield* query.nearbyTransit({
              coordinate,
              radiusMeters: 600,
              maxCount: 3,
            });
            if (nearby._tag !== "Choices") return yield* Effect.die("No stops near the pin");
            const stops = nearby.choices.slice(0, 2);
            // Distances differ per pin but round to the same 25 m buckets.
            const pinGuide = (label: string, distances: ReadonlyArray<number>) =>
              query.guide({
                origin: {
                  placeId: `coordinate:map:${label}`,
                  displayLabel: "Titik di peta",
                  resultKind: "MapPoint",
                  artifactVersion: versions.placesArtifactVersion,
                  coordinate,
                },
                destination: {
                  placeId: destination.placeId,
                  displayLabel: destination.displayLabel,
                  resultKind: destination.resultKind,
                  artifactVersion: versions.placesArtifactVersion,
                  transitPlaceId: destination.transitPlaceId,
                },
                originCandidates: stops.map((stop, index) => ({
                  transitPlaceId: stop.transitPlaceId,
                  primaryName: stop.primaryName,
                  geographicDistanceMeters: distances[index]!,
                })),
                destinationCandidates: [
                  {
                    transitPlaceId: destination.transitPlaceId,
                    primaryName: destination.displayLabel,
                    geographicDistanceMeters: 0,
                  },
                ],
                networkArtifactVersion: versions.networkArtifactVersion,
                placesArtifactVersion: versions.placesArtifactVersion,
                maximumTransfers: 3,
                maximumAlternatives: 4,
              });
            const first = yield* pinGuide("a", [105, 210]);
            const repeated = yield* pinGuide("a", [105, 210]);
            const nearbyPin = yield* pinGuide("b", [110, 205]);
            return { first, repeated, nearbyPin, stops, stats: cache.stats() };
          }),
        )
        .finally(() => runtime.dispose());

      expect(outcome.stats).toMatchObject({ computed: 1, memoryHits: 2 });
      expect(outcome.first._tag).toBe("GuidesFound");
      expect(outcome.nearbyPin._tag).toBe("GuidesFound");
      if (outcome.first._tag !== "GuidesFound" || outcome.nearbyPin._tag !== "GuidesFound") return;
      expect(outcome.repeated).toEqual(outcome.first);
      expect(outcome.nearbyPin.alternatives.map((alternative) => alternative.id)).toEqual(
        outcome.first.alternatives.map((alternative) => alternative.id),
      );
      const exact = new Map(
        outcome.stops.map((stop, index) => [
          stop.transitPlaceId,
          [
            [105, 210],
            [110, 205],
          ].map((d) => d[index]),
        ]),
      );
      let checked = 0;
      for (const [pin, response] of [outcome.first, outcome.nearbyPin].entries()) {
        for (const alternative of response.alternatives) {
          const shown = alternative.metrics.originCandidateDistanceMeters;
          if (shown === undefined) continue;
          expect(shown).toBe(exact.get(alternative.origin.transitPlaceId)?.[pin]);
          expect(alternative.alternative.metrics.originCandidateDistanceMeters).toBe(shown);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(0);
    }, 120_000);
  });
});
