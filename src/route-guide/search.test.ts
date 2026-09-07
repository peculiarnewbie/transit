import { Effect, Result } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { topologyNetwork } from "./fixtures.js";
import { compileGuideGraph, type GuideGraph, placeIdForStop } from "./graph.js";
import { compareAlternatives, searchGuidePaths } from "./search.js";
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
    "keeps a distinct transfer strategy alongside a shorter direct ride",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(
        graph,
        queryFor(graph, "stop:choice-origin", "stop:choice-destination", {
          maximumTransfers: 1,
        }),
      );
      expect(result._tag).toBe("GuidesFound");
      if (result._tag !== "GuidesFound") return;
      const lineSequences = result.alternatives.map((alternative) =>
        alternative.rideSteps
          .map((step) => step.lineOptions.map((option) => option.passengerLineName).join("/"))
          .join(">"),
      );
      expect(lineSequences).toContain("CD");
      expect(lineSequences).toContain("CA>CB");
      expect(result.alternatives[0]?.rideSteps).toHaveLength(1);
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
    "rejects identical origin and destination place sets",
    Effect.gen(function* () {
      const graph = yield* compileGraph();
      const result = yield* searchGuidePaths(graph, queryFor(graph, "stop:A", "stop:A"));
      expect(result._tag).toBe("InvalidCandidateSet");
      if (result._tag !== "InvalidCandidateSet") return;
      expect(result.reason).toMatch(/same transit place/i);
    }),
  );
});
