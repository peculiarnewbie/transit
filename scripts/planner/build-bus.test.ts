import { readFile } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Catalog } from "../../src/import/route-catalog/schema.js";
import { NetworkSnapshot } from "../../src/domain/transit/network-snapshot.js";
import { BusNetwork } from "../../src/planner/bus-data.js";
import { buildBusNetwork } from "./build-bus.js";

const artifactPath = new URL("../../public/artifacts/planner/bus.json", import.meta.url);
const sourcePath = new URL(
  "../../public/artifacts/bus-transjakarta-20260630-v2.network.json",
  import.meta.url,
);
const catalogPath = new URL(
  "../../public/artifacts/route-catalog/transjakarta-20260630-v2-catalog-v1.json",
  import.meta.url,
);

const readJson = async (url: URL): Promise<unknown> => JSON.parse(await readFile(url, "utf8"));

describe("planner bus projection", () => {
  it("contains a schema-valid, indexed official network artifact", async () => {
    const network = Schema.decodeUnknownSync(BusNetwork)(await readJson(artifactPath));
    expect(network.version).toBe("transjakarta-20260630-v2-planner-v1");
    expect(network.lines.length).toBe(256);
    expect(network.stops.length).toBeGreaterThan(7000);
    expect(new Set(network.lines.map((line) => line.code)).size).toBe(network.lines.length);
    expect(new Set(network.lines.map((line) => line.mode))).toEqual(new Set(["brt", "bus", "jak"]));
    for (const line of network.lines)
      for (const pattern of line.patterns) {
        expect(pattern.stops.length).toBeGreaterThanOrEqual(2);
        for (const offset of pattern.stops) expect(offset).toBeLessThan(network.stops.length);
        for (const offset of [...pattern.noPickup, ...pattern.noDropoff])
          expect(offset).toBeLessThan(pattern.stops.length);
        if (pattern.turn !== undefined)
          expect(pattern.turn.index).toBeLessThan(pattern.stops.length);
      }
  });

  it("keeps official categories, loops, geometry references, and boarding restrictions", async () => {
    const network = Schema.decodeUnknownSync(BusNetwork)(await readJson(artifactPath));
    const brt = network.lines.find((line) => line.code === "1");
    const jak = network.lines.find((line) => line.code === "JAK.22");
    const restricted = network.lines.find((line) => line.code === "1K");
    expect(brt?.mode).toBe("brt");
    expect(brt?.patterns.some((pattern) => pattern.geometryId !== undefined)).toBe(true);
    expect(brt?.patterns.some((pattern) => pattern.turn !== undefined)).toBe(true);
    expect(jak?.mode).toBe("jak");
    expect(jak?.patterns.map((pattern) => pattern.headsign)).toEqual(["Dwikora", "Dwikora"]);
    expect(
      jak?.patterns.every(
        (pattern) =>
          pattern.directions?.[0]?.name === "Halim" &&
          pattern.directions.at(-1)?.name === "Dwikora",
      ),
    ).toBe(true);
    expect(jak?.patterns.every((pattern) => pattern.seconds?.length === pattern.stops.length)).toBe(
      true,
    );
    expect(restricted?.patterns.some((pattern) => pattern.noPickup.length > 0)).toBe(true);
    expect(restricted?.patterns.some((pattern) => pattern.noDropoff.length > 0)).toBe(true);
  });

  it("publishes unambiguous source service spans per pattern", async () => {
    const network = Schema.decodeUnknownSync(BusNetwork)(await readJson(artifactPath));
    const allDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const line1 = network.lines.find((line) => line.code === "1");
    const shortTrips =
      line1?.patterns.filter(
        (pattern) => pattern.service?.start === 18_000 && pattern.service.end === 36_000,
      ) ?? [];
    expect(shortTrips).toHaveLength(2);
    expect(shortTrips.map((pattern) => pattern.service?.days)).toContainEqual(allDays);
    expect(shortTrips.map((pattern) => pattern.service?.days)).toContainEqual(["Sunday"]);
    expect(
      line1?.patterns.some(
        (pattern) => pattern.service?.start === 0 && pattern.service.end === 86_399,
      ),
    ).toBe(true);

    const line14a = network.lines.find((line) => line.code === "14A");
    expect(line14a?.patterns).toHaveLength(2);
    expect(line14a?.patterns.map((pattern) => pattern.service)).toEqual([
      { days: allDays, start: 18_000, end: 79_200 },
      { days: allDays, start: 18_000, end: 79_200 },
    ]);
    for (const line of network.lines)
      for (const pattern of line.patterns) {
        if (pattern.service === undefined) continue;
        expect(pattern.service.days.length).toBeGreaterThan(0);
        expect(pattern.service.start).toBeLessThan(pattern.service.end);
      }
  });

  it("rebuilds deterministically from the dated source artifacts", async () => {
    const [source, catalog] = await Promise.all([readJson(sourcePath), readJson(catalogPath)]);
    const rebuilt = Effect.runSync(
      buildBusNetwork({
        network: source,
        catalog,
        version: "transjakarta-20260630-v2-planner-v1",
      }),
    );
    const generated = await readFile(artifactPath, "utf8");
    expect(`${JSON.stringify(rebuilt)}\n`).toBe(generated);
    expect(Schema.decodeUnknownSync(NetworkSnapshot)(source).patterns.length).toBe(719);
    expect(Schema.decodeUnknownSync(Catalog)(catalog).audit.compiledRouteCount).toBe(256);
  });
});
