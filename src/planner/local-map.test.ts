import { describe, expect, it } from "vitest";

import { isBundledTile } from "./local-map.js";

describe("bundled planner basemap", () => {
  it("covers the z12 Jakarta and airport rectangle only", () => {
    expect(isBundledTile(3260, 2116, 12)).toBe(true);
    expect(isBundledTile(3264, 2120, 12)).toBe(true);
    expect(isBundledTile(3259, 2118, 12)).toBe(false);
    expect(isBundledTile(3262, 2121, 12)).toBe(false);
    expect(isBundledTile(3262, 2118, 11)).toBe(false);
  });
});
