import { Effect, Result } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { Router } from "./router.js";
import { networkFixture, queryFixture } from "./fixtures/network.js";

const route = (input: unknown, network: unknown = networkFixture) =>
  Effect.gen(function* () {
    const router = yield* Router.Service;
    return yield* router.route(input);
  }).pipe(Effect.provide(Router.layer(network)));

const singleLine = {
  _tag: "Excluded",
  routeIds: networkFixture.routes
    .filter((route) => route.id !== "route:fast")
    .map((route) => route.id),
};

describe("timetable routing regressions", () => {
  for (const [stopId, policy] of [
    ["stop:A", "pickupPolicy"],
    ["stop:D", "dropOffPolicy"],
  ] as const) {
    itEffect(
      `respects forbidden ${policy}`,
      Effect.gen(function* () {
        const network = structuredClone(networkFixture);
        network.trips = network.trips.map((trip) => ({
          ...trip,
          availability: {
            ...trip.availability,
            stopTimes: trip.availability.stopTimes.map((time) =>
              time.stopId === stopId ? { ...time, [policy]: "Forbidden" } : time,
            ),
          },
        }));
        const result = yield* route(
          queryFixture({ lineConstraint: singleLine, maximumTransfers: 0 }),
          network,
        ).pipe(Effect.result);
        expect(Result.isFailure(result)).toBe(true);
      }),
    );
  }

  itEffect(
    "uses the cheapest egress regardless of duplicate candidate order",
    Effect.gen(function* () {
      for (const candidates of [
        [
          { stopId: "stop:D", walkSeconds: 0 },
          { stopId: "stop:D", walkSeconds: 600 },
        ],
        [
          { stopId: "stop:D", walkSeconds: 600 },
          { stopId: "stop:D", walkSeconds: 0 },
        ],
      ]) {
        const result = yield* route(
          queryFixture({ destinations: candidates, lineConstraint: singleLine }),
        );
        expect(result.itineraries[0]?.arrivalSeconds).toBe(30_000);
        expect(result.itineraries[0]?.walkingSeconds).toBe(0);
      }
    }),
  );

  itEffect(
    "ranks the whole journey instead of keeping the first alighting on a line",
    Effect.gen(function* () {
      const result = yield* route(
        queryFixture({
          destinations: [
            { stopId: "stop:B", walkSeconds: 600 },
            { stopId: "stop:D", walkSeconds: 0 },
          ],
          lineConstraint: singleLine,
        }),
      );
      expect(result.itineraries[0]?.walkingSeconds).toBe(0);
      expect(result.itineraries[0]?.legs.find((leg) => leg._tag === "Transit")?.toStopId).toBe(
        "stop:D",
      );
    }),
  );

  itEffect(
    "retains required-line progress when a faster path reaches the same stop",
    Effect.gen(function* () {
      const segments = [
        {
          id: "first",
          times: [
            ["A", 28800],
            ["B", 28900],
            ["C", 29000],
          ] as const,
        },
        {
          id: "required",
          times: [
            ["B", 28900],
            ["C", 29100],
          ] as const,
        },
        {
          id: "last",
          times: [
            ["C", 29200],
            ["D", 29300],
          ] as const,
        },
      ];
      const network = {
        ...networkFixture,
        transfers: [],
        routes: segments.map(({ id }) => ({
          id,
          agencyId: "agency:test",
          sourceRefs: [],
          mode: "Bus",
          shortName: id,
        })),
        patterns: segments.map(({ id, times }) => ({
          id,
          routeId: id,
          sourceRefs: [],
          stopIds: times.map(([stop]) => `stop:${stop}`),
        })),
        trips: segments.map(({ id, times }) => ({
          id,
          patternId: id,
          serviceId: "service:weekday",
          sourceRefs: [],
          availability: {
            _tag: "Scheduled",
            frequencyWindows: [],
            stopTimes: times.map(([stop, time], sequence) => ({
              stopId: `stop:${stop}`,
              sequence,
              arrivalSeconds: time,
              departureSeconds: time,
              pickupPolicy: "Normal",
              dropOffPolicy: "Normal",
            })),
          },
        })),
      };
      const result = yield* route(
        queryFixture({ lineConstraint: { _tag: "Required", routeIds: ["required"] } }),
        network,
      );
      expect(result.itineraries[0]?.boardedRouteIds).toEqual(["first", "required", "last"]);
    }),
  );

  itEffect(
    "validates a locked loop against later occurrences of the same stop",
    Effect.gen(function* () {
      const result = yield* route(
        queryFixture({
          destinations: [{ stopId: "stop:A", walkSeconds: 0 }],
          departureSeconds: 32400,
          lineConstraint: {
            _tag: "Locked",
            legs: [
              {
                fromStopId: "stop:A",
                toStopId: "stop:A",
                routeId: "route:loop",
                patternId: "pattern:loop",
                tripId: "trip:loop",
                departureSeconds: 32400,
                arrivalSeconds: 33300,
              },
            ],
          },
        }),
      );
      expect(result.itineraries[0]?.arrivalSeconds).toBe(33300);
    }),
  );
});
