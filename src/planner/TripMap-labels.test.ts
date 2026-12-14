import { describe, expect, it } from "vitest";
import { positionNames, type LabelBox } from "./TripMap-labels.js";

const label = (
  x: number,
  y: number,
  width: number,
  height: number,
  kind: LabelBox["kind"],
): LabelBox => ({ x, y, width, height, kind });

describe("Trip map label placement", () => {
  it.each([
    {
      trip: "JIS to Blok M",
      names: [
        label(191, 45, 150, 59, "endpoint"),
        label(127, 169, 109, 44, "endpoint"),
        label(159, 53, 143, 27, "stop"),
        label(152, 134, 133, 46, "stop"),
      ],
      points: [
        { x: 127, y: 184 },
        { x: 127, y: 160 },
        { x: 180, y: 47 },
        { x: 154, y: 136 },
        { x: 123, y: 185 },
      ],
    },
    {
      trip: "Dukuh Atas to the airport via Sudirman and Duri",
      names: [
        label(244, 156, 109, 44, "endpoint"),
        label(69, 60, 150, 40, "endpoint"),
        label(246, 153, 119, 46, "stop"),
        label(223, 105, 90, 27, "stop"),
      ],
      points: [
        { x: 69, y: 75 },
        { x: 69, y: 51 },
        { x: 244, y: 155 },
        { x: 245, y: 152 },
      ],
    },
  ])(
    "keeps every key stop clear of pins and controls on a small phone for $trip",
    ({ names, points }) => {
      const viewport = { x: 320, y: 227 };
      const controls = [
        { x: 272, y: 10, width: 38, height: 38 },
        { x: 272, y: 129, width: 38, height: 83 },
      ];
      const pins = [...names, ...points];
      const layout = positionNames(names, viewport, controls, pins, pins);
      expect(layout.size).toBe(names.length);
      const occupied = [...controls];
      for (const rect of layout.values()) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.x);
        expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.y - 21);
        expect(
          occupied.some(
            (b) =>
              b.x < rect.x + rect.width &&
              b.x + b.width > rect.x &&
              b.y < rect.y + rect.height &&
              b.y + b.height > rect.y,
          ),
        ).toBe(false);
        expect(
          pins.some(
            (p) =>
              p.x > rect.x &&
              p.x < rect.x + rect.width &&
              p.y > rect.y &&
              p.y < rect.y + rect.height,
          ),
        ).toBe(false);
        occupied.push(rect);
      }
    },
  );
  it("reserves the available room for a transfer before optional intermediate stop names", () => {
    const transfer = label(29, 34, 95, 29, "stop");
    const nearby = label(30, 33, 85, 23, "name");
    const offscreen = label(-45, 1, 30, 15, "endpoint");
    const layout = positionNames(
      [nearby, offscreen, transfer],
      { x: 160, y: 80 },
      [],
      [transfer],
      [],
    );
    expect([...layout.keys()]).toEqual([transfer]);
  });
});
