import { readFile, readdir } from "node:fs/promises";
import { Effect, Layer, Result, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import { describe, expect } from "vitest";
import { itEffect } from "../../testing/effect.js";
import { compileCatalog } from "./compiler.js";
import { CatalogSource, RouteCatalog, catalogLayer, decodeCatalog } from "./loader.js";
import { DateString, Frequency } from "./raw.js";
import { corridorIdentity, namespace, passengerClass } from "./rules.js";
import { Catalog } from "./schema.js";

const fixtures = new URL("../../../test/fixtures/route-catalog/", import.meta.url);
const fixtureInput = Effect.fn("RouteCatalog.Test.fixtureInput")(function* (
  replacements: Readonly<Record<string, string>> = {},
) {
  return yield* Effect.promise(async () => {
    const files: Record<string, Uint8Array> = {};
    for (const name of (await readdir(fixtures)).filter((n) => n.endsWith(".txt")).sort())
      files[name] =
        replacements[name] !== undefined
          ? strToU8(replacements[name])
          : await readFile(new URL(name, fixtures));
    return {
      archive: zipSync(files, { mtime: new Date("2020-01-01T00:00:00Z") }),
      networkJson:
        replacements["network.json"] ?? (await readFile(new URL("network.json", fixtures), "utf8")),
      enrichmentsJson: await readFile(new URL("enrichments.json", fixtures), "utf8"),
      networkArtifact: "fixture.network.json",
    };
  });
});
const fixtureCatalog = Effect.fn("RouteCatalog.Test.fixtureCatalog")(function* () {
  return yield* compileCatalog(yield* fixtureInput());
});
const expectedNetwork = (catalog: Catalog) => ({
  artifact: catalog.network.artifact,
  sha256: catalog.network.sha256,
  generatedAt: catalog.network.generatedAt,
  routeIds: Object.keys(catalog.routes),
});
const route = (catalog: Catalog, id: string) => {
  const value = catalog.routes[namespace("route", id)];
  if (!value) throw new Error(`Missing test route ${id}`);
  return value;
};

describe("route catalog", () => {
  itEffect(
    "checks structure instead of trusting prefixes or parent presence",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      const kind = (id: string) => c.stops[namespace("stop", id)]?.kind;
      expect(kind("H1P")).toBe("halte");
      expect(kind("G1")).toBe("platform");
      expect(kind("B1")).toBe("roadside");
      expect(kind("B2")).toBe("unknown");
      expect(kind("P1")).toBe("unknown");
      expect(c.stops[namespace("stop", "P1")]?.enclosedBrt).toBeNull();
      expect(kind("H2P")).toBe("unknown");
      expect(route(c, "1").infrastructure).toMatchObject({
        totalStops: 3,
        enclosedCount: 2,
        roadside: 1,
        enclosedShare: 2 / 3,
        networkPosition: "partly",
      });
      expect(route(c, "SAB").infrastructure.networkPosition).toBe("indeterminate");
    }),
  );
  itEffect(
    "preserves premium, unknown fare and transfer semantics",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      expect(route(c, "L13E").fare).toMatchObject({ amount: 20000, premium: true, free: false });
      expect(route(c, "L13E").fare.products[0]).toMatchObject({
        transfers: null,
        transferMeaning: "unlimited-within-duration",
        transferDurationSeconds: 10800,
      });
      expect(route(c, "1").fare.products[0]?.transfers).toBe(1);
      expect(route(c, "SAB").fare).toMatchObject({
        status: "missing",
        amount: null,
        free: null,
        premium: null,
      });
      expect(c.audit.fareProducts.find((p) => p.fareId === "UNUSED")?.assignedRouteCount).toBe(0);
    }),
  );
  itEffect(
    "decodes weekday flags, exceptions, short windows and times beyond midnight",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      expect(route(c, "L13E").operating).toMatchObject({
        firstStartSeconds: 18000,
        lastEndSeconds: 21600,
        veryShortServiceWindow: true,
        minHeadwaySeconds: 900,
        typicalHeadwaySeconds: 900,
      });
      expect(route(c, "L13E").operating.nominalDays).toEqual([
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
      ]);
      expect(route(c, "L13E").operating.calendars[0]?.exceptions).toEqual([
        { date: "20260927", type: 1 },
        { date: "20260928", type: 2 },
      ]);
      expect(route(c, "SAB").operating.lastEndSeconds).toBe(90000);
      expect(route(c, "SAB").operating.scheduledOnlyTripIds).toEqual(["t4"]);
      expect(route(c, "SAB").qualityFlags).toContain("expired-calendar");
    }),
  );
  itEffect(
    "recognizes closed station-level out-and-back patterns without guessing midpoint termini",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      expect(route(c, "1").topology).toMatchObject({
        patternCount: 1,
        closedPatternCount: 1,
        form: "loop",
      });
      expect(route(c, "1").topology.termini[0]).toMatchObject({
        firstName: "Alpha A",
        lastName: "Alpha B",
      });
      expect(route(c, "1").qualityFlags).toContain("headsign-names-both-ends");
      expect(route(c, "1").topology.minLengthKm).toBeCloseTo(11.12, 2);
      expect(route(c, "L13E").topology.form).toBe("linear");
      expect(route(c, "SAB").topology.patternCount).toBe(1);
      expect(route(c, "SAB").qualityFlags).toContain("missing-shape");
    }),
  );
  itEffect(
    "treats route_list as diagnostics rather than an operating override",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      expect(c.audit.routeListUnknownTripIds).toEqual(["stale"]);
      expect(c.audit.routeListWindowMismatchTripIds).toEqual(["stale", "t1"]);
      expect(route(c, "1").operating.lastEndSeconds).toBe(79200);
    }),
  );
  itEffect(
    "uses duration-weighted median headway and keeps disjoint intervals",
    Effect.gen(function* () {
      const input = yield* fixtureInput({
        "frequencies.txt":
          "trip_id,start_time,end_time,headway_secs,exact_times\nt1,05:00:00,06:00:00,60,0\nt1,07:00:00,22:00:00,600,0\nt2,05:00:00,06:00:00,900,0\nt3,23:00:00,25:00:00,1200,0\n",
      });
      const c = yield* compileCatalog(input);
      expect(route(c, "1").operating).toMatchObject({
        minHeadwaySeconds: 60,
        typicalHeadwaySeconds: 600,
        limitedHours: true,
      });
      expect(route(c, "1").operating.windows).toHaveLength(2);
    }),
  );
  itEffect(
    "rejects invented service classes and leaves unrelated route codes ungrouped",
    Effect.gen(function* () {
      expect(corridorIdentity("1W")).toEqual({ corridorFamily: "1", variantToken: "W" });
      expect(corridorIdentity("L13E").corridorFamily).toBe("13");
      expect(corridorIdentity("B13").corridorFamily).toBeNull();
      expect(corridorIdentity("JAK.01").corridorFamily).toBeNull();
      expect(yield* passengerClass("BRT", "1")).toBe("brt-trunk");
      const bad = yield* passengerClass("Mystery", "A").pipe(Effect.result);
      expect(Result.isFailure(bad)).toBe(true);
    }),
  );
  itEffect(
    "rejects invalid dates, weekday masks and frequency intervals",
    Effect.gen(function* () {
      expect(Result.isFailure(Schema.decodeUnknownResult(DateString)("20260230"))).toBe(true);
      expect(
        Result.isFailure(
          Schema.decodeUnknownResult(Frequency)({
            trip_id: "x",
            start_time: "05:70:00",
            end_time: "06:00:00",
            headway_secs: "0",
          }),
        ),
      ).toBe(true);
      const input = yield* fixtureInput({
        "frequencies.txt":
          "trip_id,start_time,end_time,headway_secs,exact_times\nt1,06:00:00,05:00:00,600,0\n",
      });
      const result = yield* compileCatalog(input).pipe(Effect.result);
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result))
        expect(result.failure).toMatchObject({ _tag: "RouteCatalog.Error", context: "t1" });
      const invalidMask = yield* fixtureInput({
        "calendar.txt":
          "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSH,2,1,1,1,1,1,1,20260101,20271231\n",
      });
      expect(Result.isFailure(yield* compileCatalog(invalidMask).pipe(Effect.result))).toBe(true);
    }),
  );
  itEffect(
    "rejects network/GTFS sequence drift",
    Effect.gen(function* () {
      const input = yield* fixtureInput();
      const changed = input.networkJson.replace(
        /("stopIds": \[\s*)"gtfs:transjakarta:stop:G1"/,
        '$1"gtfs:transjakarta:stop:B1"',
      );
      expect(changed).not.toBe(input.networkJson);
      const result = yield* compileCatalog({ ...input, networkJson: changed }).pipe(Effect.result);
      expect(Result.isFailure(result)).toBe(true);
    }),
  );
  itEffect(
    "produces identical catalog bytes for identical inputs",
    Effect.gen(function* () {
      const input = yield* fixtureInput();
      expect(JSON.stringify(yield* compileCatalog(input))).toBe(
        JSON.stringify(yield* compileCatalog(input)),
      );
    }),
  );
  itEffect(
    "loads through an explicit source layer and rejects mismatched network versions",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      const source = Layer.succeed(
        CatalogSource,
        CatalogSource.of({ read: () => Effect.succeed(c) }),
      );
      const loaded = yield* Effect.gen(function* () {
        const service = yield* RouteCatalog;
        return yield* service.get();
      }).pipe(Effect.provide(catalogLayer(expectedNetwork(c)).pipe(Layer.provide(source))));
      expect(loaded.catalogVersion).toBe("fixture-v1");
      const result = yield* decodeCatalog(c, { ...expectedNetwork(c), sha256: "different" }).pipe(
        Effect.result,
      );
      expect(Result.isFailure(result)).toBe(true);
    }),
  );
  itEffect(
    "rejects malformed catalogs, broken evidence and inconsistent infrastructure",
    Effect.gen(function* () {
      const c = yield* fixtureCatalog();
      expect(
        Result.isFailure(Schema.decodeUnknownResult(Catalog)({ ...c, schemaVersion: "2" })),
      ).toBe(true);
      expect(
        Result.isFailure(
          yield* decodeCatalog({ ...c, evidence: {} }, expectedNetwork(c)).pipe(Effect.result),
        ),
      ).toBe(true);
      const r = route(c, "1");
      const bad = {
        ...c,
        routes: {
          ...c.routes,
          [r.id]: { ...r, infrastructure: { ...r.infrastructure, enclosedCount: 99 } },
        },
      };
      expect(
        Result.isFailure(yield* decodeCatalog(bad, expectedNetwork(c)).pipe(Effect.result)),
      ).toBe(true);
      expect(
        Result.isFailure(
          yield* decodeCatalog(c, { ...expectedNetwork(c), routeIds: [] }).pipe(Effect.result),
        ),
      ).toBe(true);
    }),
  );
  itEffect(
    "does not revive an expired weekly mask for a future added date",
    Effect.gen(function* () {
      const input = yield* fixtureInput({
        "calendar_dates.txt": "service_id,date,exception_type\nOLD,20261001,1\n",
      });
      const c = yield* compileCatalog(input);
      const old = route(c, "SAB").operating.calendars.find((c) => c.serviceId === "OLD");
      expect(old?.expired).toBe(true);
      expect(old?.exceptions).toEqual([{ date: "20261001", type: 1 }]);
    }),
  );
  itEffect(
    "classifies a recorded zero fare as free",
    Effect.gen(function* () {
      const input = yield* fixtureInput({
        "fare_rules.txt": "fare_id,route_id,origin_id,destination_id,contains_id\nGR,1,,,\n",
      });
      const c = yield* compileCatalog(input);
      expect(route(c, "1").fare).toMatchObject({
        amount: 0,
        free: true,
        premium: false,
        status: "known",
      });
    }),
  );
});
