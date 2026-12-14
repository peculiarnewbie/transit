import { describe, expect, it } from "vitest";

import { railLines } from "./rail";

describe("rail topology", () => {
  it("publishes every supported Jakarta rail family in both directions", () => {
    expect(railLines.map((line) => line.mode)).toEqual([
      "krl",
      "krl",
      "krl",
      "krl",
      "krl",
      "krl",
      "mrt",
      "lrt",
      "lrt",
      "lrt",
      "airport",
    ]);

    for (const line of railLines) {
      expect(line.patterns.length).toBeGreaterThanOrEqual(2);
      expect(line.color).toMatch(/^#[0-9a-f]{6}$/i);
      for (const stops of line.patterns) {
        expect(stops.length).toBeGreaterThanOrEqual(2);
        expect(stops[0]).toBeDefined();
        expect(stops.at(-1)).toBeDefined();
      }
    }
  });

  it("keeps station identity stable when a station is shared by patterns", () => {
    const stations = new Map<string, { name: string; lat: number; lon: number }>();

    for (const line of railLines) {
      for (const stops of line.patterns) {
        for (const stop of stops) {
          const previous = stations.get(stop.id);
          if (previous === undefined) {
            stations.set(stop.id, stop);
          } else {
            expect(stop).toEqual(previous);
          }
          expect(stop.id.startsWith(`${line.mode}:`)).toBe(true);
          expect(Number.isFinite(stop.lat)).toBe(true);
          expect(Number.isFinite(stop.lon)).toBe(true);
          expect(stop.lat).toBeGreaterThan(-7.5);
          expect(stop.lat).toBeLessThan(-5.5);
          expect(stop.lon).toBeGreaterThan(105.5);
          expect(stop.lon).toBeLessThan(108);
        }
      }
    }

    const cawang = railLines
      .filter((line) => line.code.startsWith("lrt-jabodebek"))
      .flatMap((line) => line.patterns)
      .flatMap((stops) => stops.filter((stop) => stop.name === "Cawang"));
    expect(cawang.length).toBe(4);
    expect(new Set(cawang.map((stop) => stop.id)).size).toBe(1);
  });

  it("does not present LRT Jakarta pass-through stations as boarding stops", () => {
    const line = railLines.find((candidate) => candidate.code === "lrt-jakarta");
    expect(line).toBeDefined();
    const names = line?.patterns.flatMap((stops) => stops.map((stop) => stop.name)) ?? [];
    expect(names).not.toContain("Pramuka");
    expect(names).not.toContain("Matraman");
    expect(names).not.toContain("Proklamasi");
    expect(names).toContain("Velodrome");
    expect(names).toContain("Rawamangun");
  });

  it("keeps documented supplementary KRL station points in their route positions", () => {
    const nambo = railLines.find((line) => line.code === "krl-nambo");
    const rangkasbitung = railLines.find((line) => line.code === "krl-rangkasbitung");
    expect(nambo?.patterns[0]?.map((stop) => stop.name)).toContain("Pondok Rajeg");
    expect(rangkasbitung?.patterns[0]?.map((stop) => stop.name)).toContain("Cikoya");
  });

  it("publishes the verified Basoetta airport stops and directional timings", () => {
    const line = railLines.find((candidate) => candidate.code === "basoetta");
    expect(line).toBeDefined();
    expect(line?.mode).toBe("airport");
    expect(line?.name).toBe("Commuter Line Basoetta");
    expect(line?.color).toBe("#1d4ed8");
    expect(line?.patterns.map((stops) => stops.map((stop) => stop.id))).toEqual([
      [
        "airport:manggarai",
        "airport:bni-city",
        "airport:duri",
        "airport:rawa-buaya",
        "airport:batu-ceper",
        "airport:bandara-soekarno-hatta",
      ],
      [
        "airport:bandara-soekarno-hatta",
        "airport:batu-ceper",
        "airport:rawa-buaya",
        "airport:duri",
        "airport:bni-city",
        "airport:manggarai",
      ],
    ]);
    expect(line?.seconds).toEqual([
      [0, 420, 1080, 1680, 2100, 2760],
      [0, 720, 1140, 1860, 2400, 2760],
    ]);
    for (const [index, elapsed] of (line?.seconds ?? []).entries()) {
      expect(elapsed).toHaveLength(line?.patterns[index]?.length ?? 0);
      expect(elapsed[0]).toBe(0);
      for (let stopIndex = 1; stopIndex < elapsed.length; stopIndex += 1) {
        expect(elapsed[stopIndex]).toBeGreaterThan(elapsed[stopIndex - 1] ?? -1);
      }
    }

    const bniCity = line?.patterns[0]?.[1];
    const airport = line?.patterns[0]?.at(-1);
    expect(bniCity?.id).toBe("airport:bni-city");
    expect(bniCity?.lat).toBeCloseTo(-6.2015938);
    expect(bniCity?.lon).toBeCloseTo(106.8197174);
    expect(airport?.id).toBe("airport:bandara-soekarno-hatta");
    expect(airport?.lat).toBeCloseTo(-6.12728);
    expect(airport?.lon).toBeCloseTo(106.65252);

    // Airport-line station identities must not accidentally alias ordinary
    // KRL stations at the same interchange complexes.
    expect(bniCity?.id).not.toBe("krl:bni-city");
    expect(line?.patterns[0]?.[0]?.id).not.toBe("krl:manggarai");
  });

  it("pairs every directional pattern with its reverse", () => {
    for (const line of railLines) {
      if (line.code === "krl-cikarang") continue;
      expect(line.patterns.length % 2).toBe(0);
      for (let index = 0; index < line.patterns.length; index += 2) {
        const outbound = line.patterns[index];
        const inbound = line.patterns[index + 1];
        expect(outbound).toBeDefined();
        expect(inbound).toBeDefined();
        expect(inbound?.map((stop) => stop.id)).toEqual(outbound?.map((stop) => stop.id).reverse());
      }
    }
  });
});
