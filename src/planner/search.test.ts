import { Effect } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import type { BusNetwork } from "./bus-data.js";
import { defaults, type Line, type Point, type Preferences, type Station } from "./model.js";
import { buildNetwork, type Link, type Network, PlannerError, type Pattern } from "./network.js";
import { JourneyPlanner, plannerLayer, search } from "./search.js";

const nearby = Effect.fn("Verification.nearby")(function* (
  transit: Network,
  request: Parameters<typeof search>[1],
) {
  const planner = yield* JourneyPlanner.pipe(Effect.provide(plannerLayer(transit)));
  return yield* planner.nearby(request);
});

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
    "suggests usable stops when both endpoints are beyond the walking cap",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.79, "Origin pin");
      const boarding = stop("boarding", -6.2, 106.8, "Boarding stop");
      const alighting = stop("alighting", -6.2, 106.84, "Alighting stop");
      const destination = stop("destination", -6.2, 106.85, "Destination pin");
      const transit = network(
        [origin, boarding, alighting, destination],
        [pattern(line("corridor"), [1, 2])],
      );
      const request = query(point(origin), point(destination), { walk: 300, changes: 0 });

      expect(yield* search(transit, request)).toEqual([]);
      const choices = yield* nearby(transit, request);

      expect(choices).toHaveLength(1);
      expect(choices[0]?.origin?.place.name).toBe("Boarding stop");
      expect(choices[0]?.destination?.place.name).toBe("Alighting stop");
      expect(choices[0]?.origin?.distance).toBeGreaterThan(900);
      expect(choices[0]?.destination?.distance).toBeGreaterThan(900);
      expect(choices[0]?.origin?.line.code).toBe("corridor");
      expect(choices[0]?.destination?.line.code).toBe("corridor");
    }),
  );

  itEffect(
    "does not suggest excluded lines or stops that forbid boarding or alighting",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.79, "Origin pin");
      const boarding = stop("boarding", -6.2, 106.8, "Boarding stop");
      const alighting = stop("alighting", -6.2, 106.84, "Alighting stop");
      const destination = stop("destination", -6.2, 106.85, "Destination pin");
      const request = query(point(origin), point(destination), { walk: 300, changes: 0 });

      const excluded = network(
        [origin, boarding, alighting, destination],
        [pattern(line("excluded"), [1, 2])],
      );
      expect(
        yield* nearby(excluded, {
          ...request,
          preferences: { ...request.preferences, avoid: ["bus:excluded"] },
        }),
      ).toEqual([]);

      const noPickup = network(
        [origin, boarding, alighting, destination],
        [pattern(line("no-pickup"), [1, 2], { noPickup: [0] })],
      );
      expect(yield* nearby(noPickup, request)).toEqual([]);

      const noDropoff = network(
        [origin, boarding, alighting, destination],
        [pattern(line("no-dropoff"), [1, 2], { noDropoff: [1] })],
      );
      expect(yield* nearby(noDropoff, request)).toEqual([]);
    }),
  );

  itEffect(
    "honors transfer limits and airport walking barriers",
    Effect.gen(function* () {
      const origin = stop("origin", -6.2, 106.79, "Origin pin");
      const firstBoard = stop("first-board", -6.2, 106.8, "First boarding stop");
      const interchange = stop("interchange", -6.2, 106.87, "Interchange");
      const secondAlight = stop("second-alight", -6.2, 106.94, "Second alighting stop");
      const destination = stop("destination", -6.2, 106.95, "Destination pin");
      const first = line("first");
      const second = line("second");
      const transfer = network(
        [origin, firstBoard, interchange, secondAlight, destination],
        [pattern(first, [1, 2]), pattern(second, [2, 3])],
      );
      const noTransfer = query(point(origin), point(destination), { walk: 300, changes: 0 });

      expect(yield* nearby(transfer, noTransfer)).toEqual([]);
      const oneTransfer = yield* nearby(transfer, {
        ...noTransfer,
        preferences: { ...noTransfer.preferences, changes: 1 },
      });
      expect(oneTransfer).toHaveLength(1);
      expect(oneTransfer[0]?.origin?.place.name).toBe("First boarding stop");
      expect(oneTransfer[0]?.destination?.place.name).toBe("Second alighting stop");
      expect(oneTransfer[0]?.minutes).toBeGreaterThan(0);

      const terminal = stop("terminal", -6.13013, 106.65608, "Terminal 1");
      const airportStation = stop("airport-station", -6.12729, 106.65306, "Airport station");
      const outside = stop("outside", -6.12, 106.7, "Outside airport");
      const airportLine = line("airport", "airport");
      const airport = network([terminal, airportStation, outside], [pattern(airportLine, [1, 2])]);
      const airportRequest = query(point(terminal), point(outside), {
        modes: ["airport"],
        walk: 300,
        changes: 0,
      });
      expect(yield* nearby(airport, airportRequest)).toEqual([]);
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
