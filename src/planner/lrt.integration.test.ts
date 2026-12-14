import { readFileSync } from "node:fs";

import { Effect } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { passengerNetwork } from "./passenger-network.js";
import { defaults, type Mode, type Preferences, type Query } from "./model.js";
import { searchPlaces, type PlannerPlace } from "./places.js";
import { search } from "./search.js";

const busArtifact = JSON.parse(
  readFileSync(new URL("../../public/artifacts/planner/bus.json", import.meta.url), "utf8"),
);
const network = Effect.runSync(passengerNetwork(busArtifact));

const failingGeocoder = () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return new Response("offline", { status: 503 });
  };
  return { fetcher, calls: () => calls };
};

const resolvePlace = Effect.fn("Planner.LrtIntegration.resolvePlace")(function* (
  query: string,
  expectedId: string,
  fetcher: typeof fetch,
) {
  const places = yield* Effect.tryPromise({
    try: () => searchPlaces(query, network.stops, new AbortController().signal, { fetcher }),
    catch: (cause) =>
      new Error(
        `place search failed for ${query}: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
  });
  const place = places.find((candidate) => candidate.id === expectedId);
  if (place === undefined) {
    return yield* Effect.fail(
      new Error(
        `place search did not find ${expectedId}; got ${places.map(({ id }) => id).join(", ")}`,
      ),
    );
  }
  return place;
});

const query = (
  origin: PlannerPlace,
  destination: PlannerPlace,
  changes: Preferences["changes"],
): Query => ({
  origin: { lat: origin.lat, lon: origin.lon },
  destination: { lat: destination.lat, lon: destination.lon },
  deeper: true,
  preferences: {
    ...defaults,
    modes: ["lrt"] as Mode[],
    changes,
    avoid: [],
  },
});

describe("production LRT planner scenarios", () => {
  itEffect(
    "transfers from the LRT Jabodebek Cibubur branch to the Bekasi branch at Cawang",
    Effect.gen(function* () {
      const geocoder = failingGeocoder();
      const origin = yield* resolvePlace(
        "lrt jabodebek harjamukti",
        "lrt:harjamukti",
        geocoder.fetcher,
      );
      const destination = yield* resolvePlace(
        "lrt jabodebek jatimulya",
        "lrt:jatimulya",
        geocoder.fetcher,
      );
      const journeys = yield* search(network, query(origin, destination, 1));

      expect(geocoder.calls()).toBe(2);
      const journey = journeys.find(
        (candidate) =>
          candidate.rides.length === 2 && candidate.rides.every((ride) => ride.mode === "lrt"),
      );
      expect(journey).toBeDefined();
      expect(journey?.rides.map((ride) => ride.code)).toEqual([
        "lrt-jabodebek-cibubur",
        "lrt-jabodebek-bekasi",
      ]);
      expect(journey?.rides[0]?.stops[0]?.id).toBe("lrt:harjamukti");
      expect(journey?.rides[0]?.stops.at(-1)?.id).toBe("lrt:cawang");
      expect(journey?.rides[1]?.stops[0]?.id).toBe("lrt:cawang");
      expect(journey?.rides[1]?.stops.at(-1)?.id).toBe("lrt:jatimulya");
    }),
  );

  itEffect(
    "uses the reverse LRT Jakarta service from Manggarai to Kelapa Gading",
    Effect.gen(function* () {
      const geocoder = failingGeocoder();
      const origin = yield* resolvePlace(
        "lrt jakarta manggarai",
        "lrt:manggarai",
        geocoder.fetcher,
      );
      const destination = yield* resolvePlace(
        "lrt jakarta kelapa gading",
        "lrt:kelapa-gading",
        geocoder.fetcher,
      );
      const journeys = yield* search(network, query(origin, destination, 0));

      expect(geocoder.calls()).toBe(2);
      const journey = journeys.find(
        (candidate) => candidate.rides.length === 1 && candidate.rides[0]?.code === "lrt-jakarta",
      );
      expect(journey).toBeDefined();
      expect(journey?.rides[0]?.mode).toBe("lrt");
      expect(journey?.rides[0]?.direction).toBe("Kelapa Gading");
      expect(journey?.rides[0]?.stops[0]?.id).toBe("lrt:manggarai");
      expect(journey?.rides[0]?.stops.at(-1)?.id).toBe("lrt:kelapa-gading");
      expect(journey?.rides[0]?.stops.length).toBeGreaterThan(5);
    }),
  );
});
