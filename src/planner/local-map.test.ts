import { describe, expect, it } from "vitest";

import { bundledTilePath, extendsWest, isBundledTile, mapExtent } from "./local-map.js";

describe("bundled planner basemap", () => {
  it("covers the z12 Jakarta and airport rectangle", () => {
    expect(isBundledTile(3260, 2116, 12)).toBe(true);
    expect(isBundledTile(3264, 2120, 12)).toBe(true);
    expect(isBundledTile(3259, 2118, 12)).toBe(false);
    expect(isBundledTile(3262, 2121, 12)).toBe(false);
  });

  it("covers all four z10 and nine z11 parent tiles", () => {
    for (const x of [815, 816]) {
      for (const y of [529, 530]) expect(isBundledTile(x, y, 10)).toBe(true);
    }
    for (const x of [1630, 1631, 1632]) {
      for (const y of [1058, 1059, 1060]) expect(isBundledTile(x, y, 11)).toBe(true);
    }
    expect(isBundledTile(814, 529, 10)).toBe(false);
    expect(isBundledTile(1633, 1059, 11)).toBe(false);
    expect(isBundledTile(3262, 2118, 9)).toBe(false);
  });

  it("keeps the original z12 asset names and disambiguates parents", () => {
    expect(bundledTilePath(3263, 2118, 12)).toBe("3263-2118.pbf.gz");
    expect(bundledTilePath(1631, 1059, 11)).toBe("11-1631-1059.pbf.gz");
    expect(bundledTilePath(815, 529, 10)).toBe("10-815-529.pbf.gz");
  });
});

describe("planner camera limits", () => {
  it("stays inside the regional extract on city journeys", () => {
    expect(mapExtent(extendsWest({ id: "airport:bni-city" }))).toEqual([
      [-6.86, 106.35],
      [-5.89, 107.25],
    ]);
  });

  it("still includes the two western KRL stations when selected", () => {
    for (const id of ["krl:citeras", "krl:rangkasbitung"]) {
      const west = mapExtent(extendsWest({ id }))[0][1];
      const pixelsAtZoomNine = ((106.2531322 - west) * 256 * 2 ** 9) / 360;
      expect(pixelsAtZoomNine).toBeGreaterThan(18);
    }
  });
});
