import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { itEffect } from "../testing/effect.js";
import { passengerNetwork } from "./passenger-network.js";
import { defaults, type Mode, type Point, type Preferences, type Query } from "./model.js";
import { search } from "./search.js";

const busArtifact = JSON.parse(
  readFileSync(new URL("../../public/artifacts/planner/bus.json", import.meta.url), "utf8"),
);
const network = Effect.runSync(passengerNetwork(busArtifact));

const point = (lat: number, lon: number): Point => ({ lat, lon });
const query = (
  origin: Point,
  destination: Point,
  modes: readonly Mode[] = defaults.modes,
  changes: Preferences["changes"] = defaults.changes,
  deeper = false,
  avoid: readonly string[] = [],
): Query => ({
  origin,
  destination,
  deeper,
  preferences: { ...defaults, modes: [...modes], changes, avoid: [...avoid] },
});

describe("production planner scenarios", () => {
  itEffect(
    "finds a direct MRT journey from Blok M to Bundaran HI",
    Effect.gen(function* () {
      const journeys = yield* search(
        network,
        query(point(-6.2444226, 106.7982388), point(-6.1918487, 106.8230619), ["mrt"], 0),
      );
      expect(journeys.length).toBeGreaterThan(0);
      expect(journeys[0]?.rides).toHaveLength(1);
      expect(journeys[0]?.rides[0]).toMatchObject({ mode: "mrt", code: "mrt-north-south" });
      expect(journeys[0]?.rides[0]?.stops[0]?.name).toBe("Blok M BCA");
      expect(journeys[0]?.rides[0]?.stops.at(-1)?.name).toBe("Bundaran HI Bank Jakarta");
    }),
  );

  itEffect(
    "finds a direct official bus journey when rail is excluded",
    Effect.gen(function* () {
      const journeys = yield* search(
        network,
        query(point(-6.2444226, 106.7982388), point(-6.1918487, 106.8230619), ["brt", "bus"], 0),
      );
      expect(journeys.length).toBeGreaterThan(0);
      expect(journeys[0]?.rides).toHaveLength(1);
      expect(["brt", "bus"]).toContain(journeys[0]?.rides[0]?.mode);
      expect(journeys[0]?.rides[0]?.code).toBeTruthy();
    }),
  );

  itEffect(
    "finds a useful bus-to-rail journey across the city",
    Effect.gen(function* () {
      const journeys = yield* search(
        network,
        query(
          point(-6.29, 106.841),
          point(-6.209264, 106.8489045),
          ["brt", "bus", "mrt", "krl", "lrt"],
          2,
        ),
      );
      expect(journeys.length).toBeGreaterThan(0);
      expect(
        journeys.some((journey) => {
          const modes = journey.rides.map((ride) => ride.mode);
          return modes.some((mode) => mode === "brt" || mode === "bus") && modes.includes("krl");
        }),
      ).toBe(true);
    }),
  );

  itEffect(
    "can include or exclude official Mikrotrans independently",
    Effect.gen(function* () {
      const origin = point(-6.194149, 106.83939);
      const destination = point(-6.157009, 106.89905);
      const withoutJak = yield* search(network, query(origin, destination, ["brt", "bus"], 2));
      const withJak = yield* search(network, query(origin, destination, ["brt", "bus", "jak"], 2));
      expect(
        withoutJak.every((journey) => journey.rides.every((ride) => ride.mode !== "jak")),
      ).toBe(true);
      expect(withJak.some((journey) => journey.rides.some((ride) => ride.mode === "jak"))).toBe(
        true,
      );
    }),
  );

  itEffect(
    "offers a long cross-city KRL journey and reverse-direction results",
    Effect.gen(function* () {
      const outbound = yield* search(
        network,
        query(point(-6.5942921, 106.7907907), point(-6.1373978, 106.8161055), ["krl"], 0),
      );
      const reverse = yield* search(
        network,
        query(point(-6.1373978, 106.8161055), point(-6.5942921, 106.7907907), ["krl"], 0),
      );
      expect(outbound[0]?.rides).toHaveLength(1);
      expect(outbound[0]?.rides[0]).toMatchObject({ mode: "krl", code: "krl-bogor" });
      expect(outbound[0]?.rides[0]?.direction).toBe("Jakarta Kota");
      expect(outbound[0]?.rides[0]?.stops.length).toBeGreaterThan(15);
      expect(reverse[0]?.rides).toHaveLength(1);
      expect(reverse[0]?.rides[0]).toMatchObject({ mode: "krl", code: "krl-bogor" });
      expect(reverse[0]?.rides[0]?.direction).toBe("Bogor");
      expect(reverse[0]?.rides[0]?.stops[0]?.name).toBe("Jakarta Kota");
      expect(reverse[0]?.rides[0]?.stops.at(-1)?.name).toBe("Bogor");
    }),
  );

  itEffect(
    "deepening produces an additional distinct choice",
    Effect.gen(function* () {
      const shallow = yield* search(
        network,
        query(point(-6.29, 106.841), point(-6.209264, 106.8489045), defaults.modes, 3, false),
      );
      const deeper = yield* search(
        network,
        query(point(-6.29, 106.841), point(-6.209264, 106.8489045), defaults.modes, 3, true),
      );
      expect(deeper.length).toBeGreaterThan(shallow.length);
      expect(deeper.some((journey) => !shallow.some((other) => other.id === journey.id))).toBe(
        true,
      );
    }),
  );
});
