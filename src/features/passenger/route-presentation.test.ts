import { describe, expect, it } from "vitest";

import {
  alternative,
  guideResult,
  interchangeableDirect,
  platformTransfer,
  walkingTransfer,
} from "./route-guide-fixtures.js";
import {
  directionPhrase,
  endpointConnectorsFor,
  formatDistance,
  lineDirectionsFor,
  mapStopsFor,
  readableTextOn,
  summarizeAlternative,
  timelineFor,
} from "./route-presentation.js";

const tags = (rows: ReturnType<typeof timelineFor>) => rows.map((row) => row._tag);

describe("route presentation", () => {
  it("builds a board → ride → alight timeline for a direct trip", () => {
    expect(tags(timelineFor(interchangeableDirect, "Cawang", "Grogol Reformasi"))).toEqual([
      "Board",
      "Ride",
      "Alight",
    ]);
  });

  it("collapses a same-place transfer into a single transfer node", () => {
    const rows = timelineFor(platformTransfer, "Ragunan", "Harmoni");
    expect(tags(rows)).toEqual(["Board", "Ride", "Transfer", "Ride", "Alight"]);
    expect(rows[2]).toMatchObject({
      placeName: "Rawa Barat",
      alightPlatform: "Peron G-H-J",
      boardPlatform: "Peron D-E-F",
    });
  });

  it("keeps a walking transfer as alight, walk, and board steps", () => {
    const rows = timelineFor(walkingTransfer, "Blok M", "Monas 1");
    expect(tags(rows)).toEqual(["Board", "Ride", "Alight", "Walk", "Board", "Ride", "Alight"]);
    expect(rows[3]).toEqual({
      _tag: "Walk",
      legs: [{ toName: "Sarinah", distanceMeters: 301 }],
    });
  });

  it("adds start and end places around nearby-stop connectors", () => {
    const nearby = alternative({
      id: "guide:connectors",
      rideSteps: interchangeableDirect.rideSteps,
      originCandidateDistanceMeters: 120,
      destinationCandidateDistanceMeters: 80,
    });
    const rows = timelineFor(nearby, "Kampus UKI", "Mal Taman Anggrek");
    expect(tags(rows)).toEqual(["Start", "Walk", "Board", "Ride", "Alight", "Walk", "End"]);
    expect(rows[0]).toEqual({ _tag: "Start", label: "Kampus UKI" });
    expect(rows.at(-1)).toEqual({ _tag: "End", label: "Mal Taman Anggrek" });
  });

  it("phrases shared and distinct directions for interchangeable lines", () => {
    const step = interchangeableDirect.rideSteps[0]!;
    expect(directionPhrase(lineDirectionsFor(step))).toBe(
      "9 arah Pluit · 9A arah Grogol via Semanggi",
    );
    expect(
      directionPhrase([
        { line: "6A", direction: "Balai Kota", stops: [] },
        { line: "6B", direction: "Balai Kota", stops: [] },
      ]),
    ).toBe("arah Balai Kota");
  });

  it("summarizes options without inventing time", () => {
    const result = guideResult([interchangeableDirect, platformTransfer]);
    const direct = summarizeAlternative(interchangeableDirect, 0, result);
    const transfer = summarizeAlternative(platformTransfer, 1, result);

    expect(direct).toMatchObject({
      headline: "Langsung tanpa pindah",
      boardLine: "Naik di Cawang",
      facts: ["3 halte", "± 11 km naik bus"],
      tag: "Disarankan",
    });
    expect(transfer.headline).toBe("1× pindah di Rawa Barat");
    expect(transfer.tag).toBeUndefined();
    expect(transfer.chipsByStep.map((chips) => chips.map((chip) => chip.name))).toEqual([
      ["6V"],
      ["1"],
    ]);
  });

  it("formats distances as rounded approximations", () => {
    expect(formatDistance(4)).toBe("10 m");
    expect(formatDistance(386)).toBe("390 m");
    expect(formatDistance(8_605)).toBe("8,6 km");
    expect(formatDistance(19_876)).toBe("20 km");
  });

  it("chooses readable text on light and dark line colors", () => {
    expect(readableTextOn("#FDCB1C")).toBe("#16202a");
    expect(readableTextOn("#D62126")).toBe("#ffffff");
    expect(readableTextOn("not-a-color")).toBe("#ffffff");
  });

  it("marks boarding, transfer, and alighting points once each", () => {
    expect(mapStopsFor(platformTransfer).map((stop) => [stop.name, stop.role])).toEqual([
      ["Ragunan", "board"],
      ["Rawa Barat", "transfer"],
      ["Harmoni", "alight"],
    ]);
  });

  it("links chosen places to the route only when they are apart", () => {
    const origin = { latitude: -6.3058, longitude: 106.8195 };
    const destination = { latitude: -6.17, longitude: 106.8205 };
    expect(endpointConnectorsFor(platformTransfer, origin, destination)).toEqual([
      {
        coordinates: [
          [106.8205, -6.1657],
          [106.8205, -6.17],
        ],
      },
    ]);
  });
});
