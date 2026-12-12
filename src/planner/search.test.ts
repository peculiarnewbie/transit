import { Effect } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import type { BusNetwork } from "./bus-data.js";
import { defaults, type Line, type Point, type Preferences, type Station } from "./model.js";
import { buildNetwork, type Link, type Network, PlannerError, type Pattern } from "./network.js";
import { search } from "./search.js";

interface PatternOptions {
  readonly headsign?: string;
  readonly noPickup?: readonly number[];
  readonly noDropoff?: readonly number[];
  readonly elapsed?: readonly number[];
  readonly wait?: number;
  readonly directions?: readonly { readonly index: number; readonly name: string }[];
  readonly turn?: { readonly index: number; readonly outbound: string; readonly inbound: string };
}

const stop = (id: string, lat: number, lon: number, name = id): Station => ({
  id,
  name,
  lat,
  lon,
});

const line = (code: string, mode: Line["mode"] = "bus"): Line => ({
  mode,
  code,
  name: `Test ${code}`,
  color: "#000000",
});

const pattern = (route: Line, stops: readonly number[], options: PatternOptions = {}): Pattern => ({
  line: route,
  headsign: options.headsign ?? route.name,
  stops,
  noPickup: options.noPickup ?? [],
  noDropoff: options.noDropoff ?? [],
  elapsed: options.elapsed ?? stops.map((_, index) => index * 600),
  wait: options.wait ?? 0,
  ...(options.directions === undefined ? {} : { directions: options.directions }),
  ...(options.turn === undefined ? {} : { turn: options.turn }),
});

const links = (
  count: number,
  edges: readonly (readonly [number, number, number])[] = [],
): readonly (readonly Link[])[] => {
  const result: Link[][] = Array.from({ length: count }, () => []);
  for (const [from, to, distance] of edges) {
    result[from]?.push({ to, distance });
    result[to]?.push({ to: from, distance });
  }
  return result;
};

const network = (
  stops: readonly Station[],
  patterns: readonly Pattern[],
  edges: readonly (readonly [number, number, number])[] = [],
): Network => ({
  stops,
  patterns,
  links: links(stops.length, edges),
});

const point = (station: Station): Point => ({ lat: station.lat, lon: station.lon });

const query = (
  origin: Point,
  destination: Point,
  preferences: Partial<Preferences> = {},
): Parameters<typeof search>[1] => ({
  origin,
  destination,
  deeper: false,
  preferences: {
    ...defaults,
    modes: ["bus"],
    ...preferences,
  },
});

describe("planner search invariants", () => {
  itEffect(
    "does not board at no-pickup stops or alight at no-dropoff stops",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.8);
      const destination = stop("destination", -6.21, 106.8);

      const noPickup = yield* search(
        network([origin, destination], [pattern(line("no-pickup"), [0, 1], { noPickup: [0] })]),
        query(point(origin), point(destination), { walk: 300, changes: 0 }),
      );
      const noDropoff = yield* search(
        network([origin, destination], [pattern(line("no-dropoff"), [0, 1], { noDropoff: [1] })]),
        query(point(origin), point(destination), { walk: 300, changes: 0 }),
      );

      expect(noPickup).toEqual([]);
      expect(noDropoff).toEqual([]);
    }),
  );

  itEffect(
    "preserves repeated loop stops and chooses the direction for the boarding position",
    Effect.gen(function* () {
      const loopStart = stop("loop-start", -6.2, 106.8, "Loop start");
      const repeated = stop("repeated", -6.205, 106.8, "Repeated stop");
      const loopMiddle = stop("loop-middle", -6.21, 106.8, "Loop middle");
      const loopEnd = stop("loop-end", -6.215, 106.8, "Loop end");
      const route = line("loop");
      const loop = network(
        [loopStart, repeated, loopMiddle, loopEnd],
        [
          pattern(route, [0, 1, 2, 1, 3], {
            headsign: "Loop end",
            turn: { index: 3, outbound: "Outbound", inbound: "Inbound" },
          }),
        ],
      );

      const fromStart = yield* search(
        loop,
        query(point(loopStart), point(loopEnd), { walk: 300, changes: 0 }),
      );
      const fromRepeated = yield* search(
        loop,
        query(point(repeated), point(loopEnd), { walk: 300, changes: 0 }),
      );

      expect(fromStart[0]?.rides[0]?.stops.map(({ id }) => id)).toEqual([
        "loop-start",
        "repeated",
        "loop-middle",
        "repeated",
        "loop-end",
      ]);
      expect(fromStart[0]?.rides[0]?.direction).toBe("Outbound");
      expect(fromRepeated[0]?.rides[0]?.stops.map(({ id }) => id)).toEqual([
        "repeated",
        "loop-end",
      ]);
      expect(fromRepeated[0]?.rides[0]?.direction).toBe("Inbound");
    }),
  );

  itEffect(
    "does not chain transfer links to cross a walking cap",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.8);
      const firstAlight = stop("first-alight", -6.2, 106.81);
      const middle = stop("middle", -6.2, 106.8123);
      const secondBoard = stop("second-board", -6.2, 106.8146);
      const destination = stop("destination", -6.2, 106.824);
      const first = line("first");
      const second = line("second");

      const chained = yield* search(
        network(
          [origin, firstAlight, middle, secondBoard, destination],
          [pattern(first, [0, 1]), pattern(second, [3, 4])],
          [
            [1, 2, 250],
            [2, 3, 250],
          ],
        ),
        query(point(origin), point(destination), { walk: 300, changes: 1 }),
      );

      expect(chained).toEqual([]);
    }),
  );

  itEffect(
    "honors an avoided line and still returns a walk-only journey",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.8);
      const destination = stop("destination", -6.2, 106.802);
      const route = line("avoided");
      const transit = network([origin, destination], [pattern(route, [0, 1])]);

      const withLine = yield* search(
        transit,
        query(point(origin), point(destination), { walk: 300, changes: 0 }),
      );
      const avoided = yield* search(
        transit,
        query(point(origin), point(destination), {
          walk: 300,
          changes: 0,
          avoid: ["bus:avoided"],
        }),
      );
      const walkOnly = yield* search(
        transit,
        query(point(origin), point(destination), { walk: 300, changes: 0, modes: [] }),
      );

      expect(
        withLine.some((journey) => journey.rides.some((ride) => ride.code === "avoided")),
      ).toBe(true);
      expect(avoided).toHaveLength(1);
      expect(avoided[0]).toMatchObject({ id: "walk", rides: [] });
      expect(walkOnly).toHaveLength(1);
      expect(walkOnly[0]).toMatchObject({ id: "walk", rides: [] });
    }),
  );

  itEffect(
    "returns a typed planner error for an invalid pattern stop reference",
    Effect.gen(function* () {
      const invalid: BusNetwork = {
        version: "test",
        stops: [{ id: "only-stop", name: "Only stop", lat: -6.2, lon: 106.8 }],
        lines: [
          {
            code: "broken",
            name: "Broken line",
            mode: "bus",
            color: "#000000",
            patterns: [
              {
                headsign: "Missing stop",
                stops: [0, 1],
                noPickup: [],
                noDropoff: [],
              },
            ],
          },
        ],
      };

      const result = yield* Effect.match(buildNetwork(invalid, []), {
        onFailure: (error) => ({ tag: "failure" as const, error }),
        onSuccess: () => ({ tag: "success" as const }),
      });

      expect(result.tag).toBe("failure");
      if (result.tag === "failure") {
        expect(result.error).toBeInstanceOf(PlannerError);
        expect(result.error.operation).toBe("index transit network");
        expect(result.error.cause).toBeInstanceOf(RangeError);
      }
    }),
  );
});
