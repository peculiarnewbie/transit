import { readFileSync } from "node:fs";

import { Effect } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { airportStation } from "./airport.js";
import { examples } from "./examples.js";
import { defaults, lineId, type Itinerary, type Preferences } from "./model.js";
import { passengerNetwork } from "./passenger-network.js";
import { localPlace, searchPlaces } from "./places.js";
import { groupBusRoutes, routeForSelection } from "./route-choices.js";
import { search } from "./search.js";

const network = Effect.runSync(
  passengerNetwork(
    JSON.parse(
      readFileSync(new URL("../../public/artifacts/planner/bus.json", import.meta.url), "utf8"),
    ),
  ),
);
const place = (text: string) =>
  Effect.promise(async (signal) => {
    const [selected] = await searchPlaces(text, network.stops, signal, {
      fetcher: async () => new Response(null, { status: 503 }),
    });
    if (!selected) throw new Error("No local result for " + text);
    expect(selected.id).toBe(localPlace(text, network.stops)?.id);
    return selected;
  });
const plan = Effect.fn("Verification.plan")(function* (
  from: string,
  to: string,
  options: Partial<Preferences> = {},
  deeper = false,
) {
  const origin = yield* place(from);
  const destination = yield* place(to);
  const preferences = { ...defaults, ...options };
  const trips = yield* search(network, { origin, destination, preferences, deeper });
  expect(new Set(trips.map((t) => t.id)).size).toBe(trips.length);
  for (const trip of trips) {
    expect(trip.rides.length).toBeLessThanOrEqual(preferences.changes + 1);
    expect(trip.walkAfter).toBeLessThanOrEqual(preferences.walk);
    expect(trip.walking).toBe(trip.rides.reduce((sum, r) => sum + r.walkBefore, trip.walkAfter));
    for (const [index, ride] of trip.rides.entries()) {
      expect(preferences.modes).toContain(ride.mode);
      expect(preferences.avoid).not.toContain(lineId(ride));
      expect(ride.walkBefore).toBeLessThanOrEqual(
        index === 0 ? preferences.walk : Math.min(500, preferences.walk),
      );
      expect(ride.stops.length).toBeGreaterThan(1);
    }
  }
  return trips;
});
const lines = (trip?: Itinerary) => trip?.rides.map((ride) => ride.code);

describe("Jakarta trips from passenger search", () => {
  itEffect(
    "Tomang Raya 2 → Semanggi groups buses that change at different stops on the same path",
    Effect.gen(function* () {
      const trips = yield* plan("Tomang Raya 2", "Semanggi");
      const deeper = yield* plan("Tomang Raya 2", "Semanggi", {}, true);
      const expanded = groupBusRoutes([...trips.slice(0, 3), ...deeper, ...trips]);
      for (const results of [trips, deeper, expanded]) {
        const first = results[0];
        if (!first?.options) throw new Error("Expected a group of bus options");
        expect(lines(first)).toEqual(["10H", "9A"]);
        const variants = first.options.map((trip) => lines(trip)?.join("/"));
        expect(variants).toEqual(expect.arrayContaining(["10H/9A", "10H/9", "10H/S61", "10H/1W"]));
        expect(new Set(variants).size).toBe(variants.length);
        expect(results.slice(1).some((trip) => variants.includes(lines(trip)?.join("/")))).toBe(
          false,
        );
        expect(results.map(lines)).toContainEqual(["10H"]);
        expect(results.map(lines)).toContainEqual(["8", "9A"]);
        const selected = routeForSelection(first, "|brt:10H||bus:S61|");
        expect(lines(selected)).toEqual(["10H", "S61"]);
        expect(selected.rides[1]?.stops[0]?.name).toBe("Gerbang Pemuda Arah Timur");
        expect(selected.rides[1]?.limited).toBe(true);
        expect(selected.minutes).toBe(35);
      }

      const filtered = yield* plan("Tomang Raya 2", "Semanggi", { avoid: ["brt:9A"] });
      expect(filtered.map(lines)).toContainEqual(["10H", "9"]);
      for (const trip of filtered.flatMap((choice) => choice.options ?? [choice]))
        expect(lines(trip)).not.toContain("9A");

      const walking = yield* plan("Tomang Raya 2", "Semanggi", { sort: "walk" });
      expect(lines(walking[0])).toEqual(["10H", "S61"]);
      expect(walking[0]?.options?.map(lines)).toContainEqual(["10H", "9A"]);
    }),
  );

  itEffect(
    "Lippo Mall Nusantara has its own offline pin and a walk from Semanggi",
    Effect.gen(function* () {
      const mall = yield* place("lippo mall nusan");
      expect(mall.name).toBe("Lippo Mall Nusantara");
      expect(yield* place("Plaza Semanggi")).toEqual(mall);
      expect((yield* place("Semanggi")).name).toBe("Semanggi");
      const trips = yield* plan("Tomang Raya 2", "Lippo Mall Nusantara");
      const viaSemanggi = trips.find((trip) => lines(trip)?.join("/") === "10H/9A");
      expect(viaSemanggi?.rides.at(-1)?.stops.at(-1)?.name).toBe("Semanggi");
      expect(viaSemanggi?.walkAfter).toBeGreaterThan(100);
      expect(viaSemanggi?.walkAfter).toBeLessThan(300);
    }),
  );

  itEffect(
    "Lebak Bulus → Tomang Raya offers direct 8 toward Pasar Baru and the MRT / 10H connection",
    Effect.gen(function* () {
      const trips = yield* plan("Lebak Bulus", "Tomang Raya");
      const direct = trips
        .slice(0, 3)
        .find((x) => x.rides.length === 1 && x.rides[0]?.code === "8");
      const bus = direct?.rides[0];
      expect(bus?.stops[0]?.name).toBe("Lebak Bulus");
      expect(bus?.stops.at(-1)?.name).toBe("Tomang Raya");
      expect(bus?.direction).toBe("Pasar Baru");
      expect(bus?.checkStops).toBe(true);
      const viaSenayan = trips.find((x) => lines(x)?.join("/") === "mrt-north-south/10H");
      expect(viaSenayan?.rides[1]?.stops[0]?.name).toBe("Bundaran Senayan");
      expect(viaSenayan?.rides[1]?.direction).toBe("Tanjung Priok");
      expect(lines((yield* plan("Lebak Bulus", "Tomang Raya", { changes: 0 }))[0])).toEqual(["8"]);
    }),
  );
  itEffect(
    "partial Lebak search keeps the official stop and line 8 works in both directions",
    Effect.gen(function* () {
      const selected = yield* Effect.promise(async (signal) => {
        const [candidate] = await searchPlaces("lebak", network.stops, signal, {
          fetcher: async () =>
            Response.json({
              query: "lebak",
              tookMs: 0,
              hits: [
                {
                  name: "Lebak Bulus",
                  district: "Cilandak",
                  city: "Jakarta",
                  state: "Jawa",
                  lat: -6.30167,
                  lng: 106.77969,
                  score: 5.1264706,
                },
              ],
            }),
        });
        if (candidate === undefined) throw new Error("No place result for partial Lebak");
        return candidate;
      });
      expect(selected).toMatchObject({
        id: "gtfs:transjakarta:stop:G00359",
        name: "Lebak Bulus",
      });

      const tomang = localPlace("Tomang Raya", network.stops);
      if (tomang === undefined) throw new Error("No local result for Tomang Raya");
      for (const [origin, destination] of [
        [selected, tomang],
        [tomang, selected],
      ] as const) {
        const trips = yield* search(network, {
          origin,
          destination,
          preferences: defaults,
          deeper: false,
        });
        const direct = trips.slice(0, 3).find((trip) => lines(trip)?.join("/") === "8");
        expect(direct?.rides[0]?.stops[0]?.name).toBe(origin.name);
        expect(direct?.rides[0]?.stops.at(-1)?.name).toBe(destination.name);
      }
    }),
  );
  itEffect(
    "JIS → Blok M keeps the practical bus choices ahead of complex walking alternatives",
    Effect.gen(function* () {
      const oneKilometre = yield* plan("JIS", "Blok M", { walk: 1000 });
      const best = oneKilometre[0];
      expect(lines(best)).toEqual(["14A", "1"]);
      expect(oneKilometre.slice(0, 3).map(lines)).toContainEqual(["14", "1P"]);
      expect(best?.rides[0]?.service).toMatchObject({ start: 5 * 3600, end: 22 * 3600 });
      expect(best?.rides[0]?.stops[0]?.name).toBe("Jakarta International Stadium");
      expect(best?.rides[0]?.stops.at(-1)?.name).toBe("Monumen Nasional");
      expect(best?.rides[1]?.stops[0]?.name).toBe("Monumen Nasional");
      expect(best?.rides[1]?.direction).toBe("Blok M");

      const twoKilometres = yield* plan("JIS", "Blok M", { walk: 2000 });
      expect(lines(twoKilometres[0])).toEqual([
        "krl-tanjung-priok",
        "krl-cikarang",
        "mrt-north-south",
      ]);
      expect(twoKilometres.slice(0, 3).map(lines)).toContainEqual(["14A", "1"]);
      expect(twoKilometres.slice(0, 3).map(lines)).toContainEqual(["14", "1P"]);
      expect(yield* plan("JIS", "Blok M", { walk: 2000, changes: 0 })).toHaveLength(0);

      const alternate = yield* plan("JIS", "Blok M", {
        modes: ["bus", "brt"],
        avoid: ["bus:14A"],
        changes: 1,
      });
      expect(lines(alternate[0])).toEqual(["14", "1P"]);
      expect(yield* plan("JIS", "Blok M", { changes: 0 })).toHaveLength(0);
    }),
  );
  itEffect(
    "Dukuh Atas → Soekarno Hatta uses BNI City, with a separate bus alternative on expansion",
    Effect.gen(function* () {
      const station = yield* place("Soekarno Hatta");
      expect(station.id).toBe(airportStation.id);
      const regular = yield* plan("Dukuh Atas", "Soekarno Hatta");
      const first = regular[0];
      expect(lines(first)).toEqual(["basoetta"]);
      expect(first?.rides[0]?.stops.map((stop) => stop.name)).toEqual([
        "BNI City",
        "Duri",
        "Rawa Buaya",
        "Batu Ceper",
        "Bandara Soekarno-Hatta",
      ]);
      expect(first?.rides[0]?.seconds).toBe(39 * 60);
      expect(first?.walkAfter).toBe(0);
      const more = yield* plan("Dukuh Atas", "CGK", {}, true);
      expect(more.some((t) => lines(t)?.join("/") === "1/SH2")).toBe(true);
      const bus = yield* plan("Dukuh Atas", "Soetta", { modes: ["brt", "bus"] });
      expect(lines(bus[0])).toEqual(["1", "SH2"]);
      expect(bus[0]?.rides.at(-1)?.stops.at(-1)?.name).toBe("Stasiun KA Bandara");
    }),
  );
  for (const terminal of [1, 2, 3]) {
    itEffect(
      "Dukuh Atas ↔ Terminal " + terminal + " uses the airport interchange in both directions",
      Effect.gen(function* () {
        const out = yield* plan("Dukuh Atas", "Terminal " + terminal);
        expect(lines(out[0])).toEqual(["basoetta", "skytrain"]);
        expect(out[0]?.rides[1]?.stops.at(-1)?.id).toBe("skytrain:" + terminal);
        const back = yield* plan("T" + terminal, "Dukuh Atas");
        expect(lines(back[0])).toEqual(["skytrain", "basoetta"]);
        expect(back[0]?.rides[1]?.stops.at(-1)?.name).toBe("BNI City");
        expect(yield* plan("CGK", "Terminal " + terminal, { modes: [], walk: 2000 })).toHaveLength(
          0,
        );
      }),
    );
  }
  itEffect(
    "Bogor → Jakarta Kota and Blok M → Bundaran HI are searchable from the example menu",
    Effect.gen(function* () {
      for (const [from, to] of examples) {
        const origin = localPlace(from, network.stops);
        const destination = localPlace(to, network.stops);
        if (!origin || !destination) throw new Error("Unresolved example " + from + " to " + to);
        const result = yield* search(network, {
          origin,
          destination,
          deeper: false,
          preferences: defaults,
        });
        expect(result.length).toBeGreaterThan(0);
      }
      expect(lines((yield* plan("Stasiun Bogor", "Jakarta Kota"))[0])).toEqual(["krl-bogor"]);
      const downtown = yield* plan("Blok M", "Bundaran HI");
      expect(downtown.slice(0, 3).map(lines)).toContainEqual(["1"]);
      expect(downtown.slice(0, 3).map(lines)).toContainEqual(["mrt-north-south"]);
    }),
  );
  itEffect(
    "Walking-only trips honor both short and five-kilometre limits",
    Effect.gen(function* () {
      const walk = yield* plan("Grand Indonesia", "Bundaran HI", { modes: [], walk: 1000 });
      expect(lines(walk[0])).toEqual([]);
      expect(walk[0]?.walking).toBeGreaterThan(0);
      const longWalk = yield* plan("Dukuh Atas", "Blok M", { modes: [], walk: 5000 });
      expect(lines(longWalk[0])).toEqual([]);
      expect(longWalk[0]?.walking).toBeGreaterThan(2000);
      expect(yield* plan("Dukuh Atas", "Blok M", { modes: [], walk: 2000 })).toHaveLength(0);
      expect(
        yield* plan("Dukuh Atas", "CGK", { walk: 300, changes: 0, modes: ["airport"] }),
      ).toHaveLength(0);
    }),
  );
});
