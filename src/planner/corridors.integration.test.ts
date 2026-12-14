import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";

import { RouteGuideCase } from "../acceptance/route-helper/route-guide-case.js";
import { itEffect } from "../testing/effect.js";
import { Preferences, defaults, type Itinerary } from "./model.js";
import { passengerNetwork } from "./passenger-network.js";
import { localPlace, type PlannerPlace } from "./places.js";
import { search } from "./search.js";

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const cases = Schema.decodeUnknownSync(Schema.Array(RouteGuideCase))(
  read("../../test/fixtures/route-helper/route-guide-cases.json"),
).filter((item) => item.outcome === "Supported");
const network = Effect.runSync(passengerNetwork(read("../../public/artifacts/planner/bus.json")));
const resolved = new Map<string, PlannerPlace>();

const resolve = (name: string) => {
  const place = resolved.get(name) ?? localPlace(name, network.stops);
  if (!place) throw new Error("Unresolved corridor endpoint " + name);
  resolved.set(name, place);
  return place;
};

// The old guide groups interchangeable buses and checks specific platform
// labels. A planner card names one line per boarding. Here we check that a
// reviewed sequence of line numbers is available within the transfer budget.
const reviewed = (item: RouteGuideCase, trip: Itinerary) =>
  item.acceptableSequences.some(
    ({ steps }) =>
      steps.length === trip.rides.length &&
      steps.every((step, i) =>
        step.lineOptions.some((option) => option.line === trip.rides[i]?.code),
      ),
  );

describe("Reviewed TransJakarta corridors", () => {
  for (const item of cases) {
    // These two corpus labels describe an area and a review condition,
    // respectively. Use the actual passenger stops declared by the corpus.
    const from = item.id === "route:cengkareng-kampung-rambutan" ? "Kalideres" : item.origin.label;
    const to = item.id === "route:gap-disputed-headsign" ? "Pluit" : item.destination.label;
    itEffect(
      item.id + " · " + from + " → " + to,
      Effect.gen(function* () {
        const origin = resolve(from);
        const destination = resolve(to);
        const changes = Schema.decodeUnknownSync(Preferences.fields.changes)(
          item.maximumTransferCount,
        );
        const results = yield* search(network, {
          origin,
          destination,
          deeper: false,
          preferences: { ...defaults, changes, modes: ["brt", "bus"] },
        });
        expect(results.length).toBeGreaterThan(0);
        for (const trip of results) {
          expect(trip.rides.length).toBeLessThanOrEqual(changes + 1);
          expect(trip.rides.every((ride) => ride.mode === "brt" || ride.mode === "bus")).toBe(true);
        }
        if (item.id === "route:ancol-blokm") {
          // The reviewed 1W → 1 changes at Kejaksaan Agung. On the production
          // pattern, 1W continues to Blok M Jalur 4 one stop later. Stay aboard.
          const direct = results.find((t) => t.rides.length === 1 && t.rides[0]?.code === "1W");
          expect(direct?.rides[0]?.stops[0]?.name).toBe("Ancol");
          expect(direct?.rides[0]?.stops.slice(-2).map((s) => s.name)).toEqual([
            "Kejaksaan Agung",
            "Blok M Jalur 4",
          ]);
        } else {
          expect(
            results.some((trip) => reviewed(item, trip)),
            results.map((t) => t.id).join(", "),
          ).toBe(true);
        }
      }),
    );
  }
});
