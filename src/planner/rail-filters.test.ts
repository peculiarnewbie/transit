import { describe, expect, it } from "vitest";
import { badge, savedLineTitle, serviceTitle } from "./display.js";
import { defaults, lineId } from "./model.js";
import { railChoices, selectedLines, selectLines, otherExclusions } from "./rail-filters.js";
import { trains } from "./rail-services.js";
import { asQuery, fromQuery, sample } from "./trips.js";

describe("rail choices", () => {
  it("distinguishes every service in the trip summary, including both B branches", () => {
    expect(railChoices.map(lineId).map(savedLineTitle)).toEqual(railChoices.map(serviceTitle));
    expect(savedLineTitle("bus:14A")).toBe("14A");
    expect(new Set(railChoices.map(serviceTitle)).size).toBe(railChoices.length);
    expect([trains.bogor, trains.nambo].map(badge)).toEqual(["B", "B"]);
    expect([trains.priok, trains.cikarang, trains.mrt].map(serviceTitle)).toEqual([
      "KRL TP",
      "KRL C",
      "MRT",
    ]);
    expect([trains.jakarta, trains.cibubur, trains.bekasi].map(badge)).toEqual(["S", "CB", "BK"]);
  });
  it("round-trips partial groups, preserving bus exclusions and all unrelated settings", () => {
    const original = { ...defaults, avoid: ["bus:14A", lineId(trains.cikarang)] };
    const preferences = selectLines(original, "lrt", [trains.cibubur]);
    const saved = fromQuery(asQuery({ ...sample, preferences }), defaults).preferences;
    expect(selectedLines(saved, "lrt")).toEqual([trains.cibubur]);
    expect(selectedLines(saved, "krl")).not.toContain(trains.cikarang);
    expect(otherExclusions(saved)).toEqual(["bus:14A"]);
    expect(selectLines(saved, "lrt", selectedLines(defaults, "lrt")).avoid).toEqual(original.avoid);
  });
  it("clears the last line, then enables just the chosen service", () => {
    const none = selectLines(defaults, "krl", []);
    expect(none.modes).not.toContain("krl");
    expect(none.avoid).toEqual([]);
    const single = selectLines(none, "krl", [trains.nambo]);
    expect(selectedLines(single, "krl")).toEqual([trains.nambo]);
    expect(selectedLines(single, "lrt")).toEqual(selectedLines(defaults, "lrt"));
    const excluded = { ...defaults, avoid: [lineId(trains.mrt)] };
    expect(selectedLines(excluded, "mrt")).toEqual([]);
    expect(selectLines(excluded, "mrt", [trains.mrt]).avoid).toEqual([]);
  });
});
