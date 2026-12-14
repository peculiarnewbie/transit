import { Effect, Result } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { topologyNetwork } from "./fixtures.js";
import { compileGuideGraph, type GuideGraph, placeIdForStop } from "./graph.js";
import { compareAlternatives, searchGuidePaths } from "./search.js";
import { defaultGuidePolicy, guideCost, type GuidePolicy } from "./guide-policy.js";
import type { LineProfile } from "./line-profile.js";
import { GuideSearchExceeded, type RouteGuideQuery } from "./model.js";

const queryFor = (
  graph: GuideGraph,
  originStopId: string,
  destinationStopId: string,
  overrides: Partial<RouteGuideQuery> = {},
): RouteGuideQuery => {
  const originPlaceId = placeIdForStop(graph, originStopId);
  const destinationPlaceId = placeIdForStop(graph, destinationStopId);
  if (originPlaceId === undefined || destinationPlaceId === undefined) {
    throw new Error("missing places");
  }
  return {
    origins: [{ transitPlaceId: originPlaceId as never }],
    destinations: [{ transitPlaceId: destinationPlaceId as never }],
    maximumTransfers: 2,
    maximumOriginCandidates: 8,
    maximumDestinationCandidates: 8,
    maximumAlternatives: 6,
    maximumExpandedStates: 50_000,
    ...overrides,
  };
};

const compileGraph = () =>
  compileGuideGraph({
    snapshot: topologyNetwork,
    sourceArtifactVersion: "fixture-topology-v1",
  });

describe("route-guide search", () => {
  itEffect(
    "finds a direct ride and prefers it over transfers",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(graph, queryFor(graph, "stop:A", "stop:D"));
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(result.alternatives[0]?.metrics.transferCount).toBe(0);
      expect(result.alternatives[0]?.rideSteps).toHaveLength(1);
      expect(result.expandedStates).toBeLessThan(50);
    }),
  );

  itEffect(
    "does not suggest walking to the next stop to board the same service",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const originPlaceId = placeIdForStop(graph, "stop:A");
      const nextStopPlaceId = placeIdForStop(graph, "stop:B");
      const destinationPlaceId = placeIdForStop(graph, "stop:D");
      const result = yield* searchGuidePaths(graph, {
        origins: [
          { transitPlaceId: originPlaceId as never, geographicDistanceMeters: 0 },
          { transitPlaceId: nextStopPlaceId as never, geographicDistanceMeters: 250 },
        ],
        destinations: [
          { transitPlaceId: destinationPlaceId as never, geographicDistanceMeters: 0 },
        ],
        maximumTransfers: 0,
        maximumOriginCandidates: 8,
        maximumDestinationCandidates: 8,
        maximumAlternatives: 12,
        maximumExpandedStates: 50_000,
      });
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const lineOne = result.alternatives.filter(
        (alternative) => alternative.rideSteps[0]?.lineOptions[0]?.passengerLineName === "1",
      );
      expect(lineOne).toHaveLength(1);
      expect(lineOne[0]?.rideSteps[0]?.boarding.placeName).toBe("Alpha");
    }),
  );

  itEffect(
    "keeps only the useful direction when one line can reach the destination both ways",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:loop-a", "stop:loop-c", { maximumTransfers: 0 }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(result.alternatives).toHaveLength(1);
      const step = result.alternatives[0]?.rideSteps[0];
      expect(step?.lineOptions[0]?.passengerLineName).toBe("L");
      expect(step?.lineOptions[0]?.directionLabel).toBe("Loop reverse");
      expect(step?.lineOptions[0]?.intermediatePlaces).toEqual([]);
    }),
  );

  itEffect(
    "never leaves and later re-boards the same passenger line",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 2 }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      for (const alternative of result.alternatives) {
        const lineNames = alternative.rideSteps.flatMap((step) =>
          step.lineOptions.map((option) => option.passengerLineName),
        );
        expect(new Set(lineNames).size).toBe(lineNames.length);
      }
    }),
  );

  itEffect(
    "keeps a distinct transfer strategy alongside a shorter direct ride when it is competitive",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const sequencesWith = (policy: RouteGuideQuery["policy"]) =>
        searchGuidePaths(
          graph,
          queryFor(graph, "stop:choice-origin", "stop:choice-destination", {
            maximumTransfers: 1,
            ...(policy === undefined ? {} : { policy }),
          }),
        ).pipe(
          Effect.map((result) =>
            result._tag !== "GuidesFound"
              ? []
              : result.alternatives.map((alternative) =>
                  alternative.rideSteps
                    .map((step) =>
                      step.lineOptions.map((option) => option.passengerLineName).join("/"),
                    )
                    .join(">"),
                ),
          ),
        );
      const lenient = yield* sequencesWith({ ...defaultGuidePolicy, maximumCostRatio: 10 });
      expect(lenient[0]).toBe("CD");
      expect(lenient).toContain("CA>CB");
      // By default a strategy costing far more than the best is not offered.
      const strict = yield* sequencesWith({
        ...defaultGuidePolicy,
        maximumCostRatio: 1,
        maximumCostSlackMeters: 0,
      });
      expect(strict).toEqual(["CD"]);
    }),
  );

  itEffect(
    "groups 9 and 9A into one interchangeable ride step",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:cawang", "stop:grogol", { maximumTransfers: 0 }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const step = result.alternatives[0]?.rideSteps[0];
      expect(step?.lineOptions.map((option) => option.passengerLineName).sort()).toEqual([
        "9",
        "9A",
      ]);
      expect(result.alternatives).toHaveLength(1);
      expect(step?.lineOptions.every((option) => option.directionLabel.length > 0)).toBe(true);
    }),
  );

  itEffect(
    "keeps lookalike lines separate when boarding platforms differ",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const originPlace = placeIdForStop(graph, "stop:lookalike-a1");
      const destinationPlace = placeIdForStop(graph, "stop:lookalike-c");
      const result = yield* searchGuidePaths(graph, {
        origins: [{ transitPlaceId: originPlace as never }],
        destinations: [{ transitPlaceId: destinationPlace as never }],
        maximumTransfers: 0,
        maximumOriginCandidates: 8,
        maximumDestinationCandidates: 8,
        maximumAlternatives: 6,
        maximumExpandedStates: 50_000,
      });
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const lineSets = result.alternatives.map((alternative) =>
        alternative.rideSteps[0]?.lineOptions.map((option) => option.passengerLineName).sort(),
      );
      expect(lineSets.some((lines) => lines?.length === 1 && lines[0] === "L1")).toBe(true);
      expect(lineSets.some((lines) => lines?.length === 1 && lines[0] === "L2")).toBe(true);
      expect(lineSets.some((lines) => lines?.join(",") === "L1,L2")).toBe(false);
    }),
  );

  itEffect(
    "suppresses a circuit that returns to the boarding place before the same destination place",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:detour-origin-fast", "stop:detour-destination-fast", {
          maximumTransfers: 0,
        }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      expect(result.alternatives).toHaveLength(1);
      expect(result.alternatives[0]?.rideSteps[0]?.lineOptions[0]?.passengerLineName).toBe("D1");
    }),
  );

  itEffect(
    "returns one passenger choice when the same lines have several transfer points",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 1 }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const sameLines = result.alternatives.filter(
        (alternative) =>
          alternative.rideSteps.map((step) => step.lineOptions[0]?.passengerLineName).join(">") ===
          "1>2",
      );
      expect(sameLines).toHaveLength(1);
      expect(sameLines[0]?.transfers).toHaveLength(1);
    }),
  );

  itEffect(
    "uses a bounded straight-line walk only as a disclosed transfer",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:walk-origin", "stop:walk-destination", {
          maximumTransfers: 1,
        }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const first = result.alternatives[0];
      expect(first?.rideSteps.map((step) => step.lineOptions[0]?.passengerLineName)).toEqual([
        "WI",
        "WO",
      ]);
      expect(first?.transfers[0]?.evidence._tag).toBe("StraightLineWalk");
      expect(first?.metrics.straightLineWalkDistanceMeters).toBeGreaterThan(250);
      expect(first?.metrics.straightLineWalkDistanceMeters).toBeLessThanOrEqual(400);
      expect(first?.metrics.journeyDistanceMeters).toBeGreaterThan(
        first?.metrics.straightLineWalkDistanceMeters ?? 0,
      );
    }),
  );

  itEffect(
    "is deterministic under origin candidate order permutation",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const base = queryFor(graph, "stop:A", "stop:D");
      const permuted: RouteGuideQuery = {
        ...base,
        origins: [...base.origins].reverse(),
        destinations: [...base.destinations].reverse(),
      };
      const first = yield* searchGuidePaths(graph, base);
      const second = yield* searchGuidePaths(graph, permuted);
      expect(first._tag).toBe("GuidesFound");
      expect(second._tag).toBe("GuidesFound");
      if (first._tag !== "GuidesFound" || second._tag !== "GuidesFound") return;
      expect(first.alternatives.map((alternative) => alternative.id)).toEqual(
        second.alternatives.map((alternative) => alternative.id),
      );
    }),
  );

  itEffect(
    "ranks with the documented lexicographic policy",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 2 }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const sorted = [...result.alternatives].sort(compareAlternatives);
      expect(sorted.map((alternative) => alternative.id)).toEqual(
        result.alternatives.map((alternative) => alternative.id),
      );
      for (let index = 1; index < result.alternatives.length; index += 1) {
        expect(
          compareAlternatives(result.alternatives[index - 1]!, result.alternatives[index]!),
        ).toBeLessThanOrEqual(0);
      }
    }),
  );

  itEffect(
    "reports search exhaustion separately from an established no-route result",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:A", "stop:F", {
          maximumTransfers: 2,
          maximumExpandedStates: 1,
        }),
      ).pipe(Effect.result);
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure).toBeInstanceOf(GuideSearchExceeded);
        expect(result.failure.expandedStates).toBeLessThanOrEqual(1);
      }
    }),
  );

  itEffect(
    "trades the least promising pending states for better ones under a tight budget",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const withWorkRatio = (searchWorkRatio: number) =>
        searchGuidePaths(
          graph,
          queryFor(graph, "stop:A", "stop:F", {
            maximumAlternatives: 1,
            maximumExpandedStates: 10,
            policy: { ...defaultGuidePolicy, searchWorkRatio },
          }),
        );
      const unlimited = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:A", "stop:F", { maximumAlternatives: 1 }),
      );
      // Refusing new states once ten are generated never reaches F.
      const refused = yield* withWorkRatio(1).pipe(Effect.flip);
      expect(refused).toBeInstanceOf(GuideSearchExceeded);
      // Generating 15 through a queue of ten keeps the states that lead there.
      const traded = yield* withWorkRatio(1.5);
      expect(traded._tag).toBe("GuidesFound");
      if (traded._tag !== "GuidesFound" || unlimited._tag !== "GuidesFound") return;
      expect(guideCost(traded.alternatives[0]!.metrics, defaultGuidePolicy)).toBe(
        guideCost(unlimited.alternatives[0]!.metrics, defaultGuidePolicy),
      );
    }),
  );

  itEffect(
    "rejects identical origin and destination place sets",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(graph, queryFor(graph, "stop:A", "stop:A"));
      expect(result._tag).toBe("InvalidCandidateSet");
      if (result._tag !== "InvalidCandidateSet") return;
      expect(result.reason).toMatch(/same transit place/i);
    }),
  );

  describe("line-category levers", () => {
    const profile = (
      lineClass: LineProfile["lineClass"],
      overrides: Partial<LineProfile> = {},
    ) => ({
      lineClass,
      fareIdr: 3_500,
      premiumFare: false,
      limitedDays: false,
      days: [],
      limitedHours: false,
      firstStartSeconds: null,
      lastEndSeconds: null,
      halteNetwork: "entirely" as const,
      roadsideStops: 0,
      unknownStops: 0,
      ...overrides,
    });
    const catalogGraph = (
      lines: Record<string, LineProfile>,
      stops: Record<string, "h" | "r"> = {},
    ) =>
      compileGuideGraph({
        snapshot: topologyNetwork,
        sourceArtifactVersion: "fixture-topology-v1",
        lineCatalog: {
          schemaVersion: "1",
          catalogVersion: "fixture",
          networkSha256: "0".repeat(64),
          lines,
          stops,
        },
      });
    const lenient = { ...defaultGuidePolicy, maximumCostRatio: 10, maximumCostSlackMeters: 20_000 };
    const sequences = (graph: GuideGraph, policy: GuidePolicy) =>
      searchGuidePaths(
        graph,
        queryFor(graph, "stop:choice-origin", "stop:choice-destination", {
          maximumTransfers: 1,
          policy,
        }),
      ).pipe(
        Effect.map((result) =>
          result._tag !== "GuidesFound"
            ? []
            : result.alternatives.map((alternative) =>
                alternative.rideSteps
                  .map((step) =>
                    step.lineOptions.map((option) => option.passengerLineName).join("/"),
                  )
                  .join(">"),
              ),
        ),
      );

    itEffect(
      "excludes line classes outside the included set",
      Effect.gen(function* () {
        const graph = yield* catalogGraph({
          "route:choice-direct": profile("premium"),
          "route:choice-first": profile("brt-trunk"),
          "route:choice-second": profile("brt-branch"),
        });
        const brtOnly = yield* sequences(graph, {
          ...lenient,
          includedLineClasses: ["brt-trunk", "brt-branch"],
        });
        expect(brtOnly).toEqual(["CA>CB"]);
      }),
    );

    itEffect(
      "penalizes premium and limited-service lines without hiding them",
      Effect.gen(function* () {
        const graph = yield* catalogGraph({
          "route:choice-direct": profile("premium", { premiumFare: true, limitedDays: true }),
        });
        const neutral = yield* sequences(graph, {
          ...lenient,
          lineClassPenaltyMeters: {},
          limitedServicePenaltyMeters: 0,
        });
        expect(neutral[0]).toBe("CD");
        const penalized = yield* sequences(graph, {
          ...lenient,
          lineClassPenaltyMeters: { premium: 10_000 },
          limitedServicePenaltyMeters: 5_000,
        });
        expect(penalized[0]).toBe("CA>CB");
        expect(penalized).toContain("CD");
      }),
    );

    itEffect(
      "can forbid lines with roadside stops or boarding at roadside stops",
      Effect.gen(function* () {
        const graph = yield* catalogGraph(
          {
            "route:choice-direct": profile("urban-feeder", { roadsideStops: 3 }),
            "route:choice-first": profile("brt-trunk"),
            "route:choice-second": profile("brt-trunk"),
          },
          { "stop:choice-transfer": "r" },
        );
        expect(
          yield* sequences(graph, { ...lenient, excludeLinesWithRoadsideStops: true }),
        ).toEqual(["CA>CB"]);
        expect(yield* sequences(graph, { ...lenient, roadsideStopPolicy: "exclude" })).toEqual([
          "CD",
        ]);
      }),
    );
  });

  describe("deepening bounds", () => {
    itEffect(
      "reports only paths with at least the minimum transfer count",
      Effect.gen(function* () {
        const graph = yield* compileGraph();
        const result = yield* searchGuidePaths(
          graph,
          queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 2, minimumTransfers: 1 }),
        );
        expect(result._tag).toBe("GuidesFound");
        if (result._tag !== "GuidesFound") return;
        for (const alternative of result.alternatives)
          expect(alternative.metrics.transferCount).toBeGreaterThanOrEqual(1);
      }),
    );

    itEffect(
      "keeps everything within the cost cut and expands no more states",
      Effect.gen(function* () {
        const graph = yield* compileGraph();
        const query = queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 2 });
        const unbounded = yield* searchGuidePaths(graph, query);
        expect(unbounded._tag).toBe("GuidesFound");
        if (unbounded._tag !== "GuidesFound") return;
        const best = unbounded.alternatives[0]!;
        const cut = guideCost(best.metrics, defaultGuidePolicy);
        const bounded = yield* searchGuidePaths(graph, { ...query, maximumCost: cut });
        expect(bounded._tag).toBe("GuidesFound");
        if (bounded._tag !== "GuidesFound") return;
        expect(bounded.alternatives[0]?.id).toBe(best.id);
        expect(bounded.expandedStates).toBeLessThanOrEqual(unbounded.expandedStates ?? 0);
      }),
    );

    itEffect(
      "finds nothing when the cut is below every path",
      Effect.gen(function* () {
        const graph = yield* compileGraph();
        const result = yield* searchGuidePaths(
          graph,
          queryFor(graph, "stop:A", "stop:F", { maximumTransfers: 2, maximumCost: 1 }),
        );
        expect(result._tag).toBe("NoTopologicalRoute");
      }),
    );
  });
});
