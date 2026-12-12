import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { itEffect } from "../testing/effect.js";
import { defaults, lineId, type Query } from "./model.js";
import { passengerNetwork } from "./passenger-network.js";
import { trains } from "./rail-services.js";
import { JourneyPlanner, plannerLayer } from "./search.js";
import { sample } from "./trips.js";

const network = Effect.runSync(
  passengerNetwork(
    JSON.parse(
      readFileSync(new URL("../../public/artifacts/planner/bus.json", import.meta.url), "utf8"),
    ),
  ),
);
const planner = Effect.runSync(JourneyPlanner.pipe(Effect.provide(plannerLayer(network))));
const bsd = { name: "BSD", lat: -6.3054, lon: 106.64734 };
const hi = sample.destination;
const outbound: Query = { origin: bsd, destination: hi, preferences: defaults, deeper: false };

// Replay each tap against the normal planner, including the chosen service
// and duration. The trip must start/end at the advertised stop itself.
const verify = Effect.fn("Verification.nearby")(function* (query: Query) {
  expect(yield* planner.plan(query)).toHaveLength(0);
  const choices = yield* planner.nearby(query);
  for (const choice of choices) {
    const trips = yield* planner.plan({
      ...query,
      origin: choice.origin?.place ?? query.origin,
      destination: choice.destination?.place ?? query.destination,
    });
    const selected = trips.find((trip) => trip.id === choice.route);
    expect(selected?.minutes).toBe(choice.minutes);
    if (choice.origin) expect(selected?.rides[0]?.stops[0]?.id).toBe(choice.origin.place.id);
    if (choice.destination)
      expect(selected?.rides.at(-1)?.stops.at(-1)?.id).toBe(choice.destination.place.id);
  }
  return choices;
});

describe("nearby passenger stops", () => {
  itEffect(
    "offers Cisauk and Serpong BSD in either direction, skipping drop-off-only Edutown 1",
    Effect.gen(function* () {
      for (const reverse of [false, true]) {
        const choices = yield* verify(
          reverse ? { ...outbound, origin: hi, destination: bsd } : outbound,
        );
        const side = reverse ? "destination" : "origin";
        expect(choices.map((c) => c[reverse ? "origin" : "destination"])).toEqual([
          undefined,
          undefined,
        ]);
        expect(
          choices.map((c) => {
            const stop = c[side]!;
            return [stop.place.name, stop.distance, lineId(stop.line)];
          }),
        ).toEqual([
          ["Cisauk", 2141, lineId(trains.rangkasbitung)],
          ["Serpong BSD", 2142, "bus:S11"],
        ]);
      }
    }),
  );
  itEffect(
    "respects rail exclusions and walking only",
    Effect.gen(function* () {
      const avoid = [lineId(trains.rangkasbitung)];
      const buses = yield* verify({ ...outbound, preferences: { ...defaults, avoid } });
      expect(buses[0]?.origin?.line.code).toBe("S11");
      for (const choice of buses) expect(choice.origin?.line.mode).toBe("bus");
      expect(yield* verify({ ...outbound, preferences: { ...defaults, modes: [] } })).toEqual([]);
    }),
  );
  itEffect(
    "uses the actual map pin for BSD City and preserves the Lebak Bulus namesake stop",
    Effect.gen(function* () {
      const city = yield* verify({
        ...outbound,
        origin: { name: "BSD City", lat: -6.30177, lon: 106.64297 },
      });
      expect(city[0]?.origin).toMatchObject({ place: { name: "Cisauk" }, distance: 2476 });
      const lebak = yield* verify({
        origin: { name: "Lebak Bulus", lat: -6.30167, lon: 106.77969 },
        destination: { name: "Tomang Raya", lat: -6.17683, lon: 106.800344 },
        preferences: { ...defaults, walk: 300 },
        deeper: false,
      });
      expect(lebak.some((c) => c.origin?.place.name === "Lebak Bulus")).toBe(true);
    }),
  );
});
