import { readFile } from "node:fs/promises";
import { Deferred, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import type { Ride } from "./model.js";
import {
  decodeShapePolyline,
  loadShape,
  prefetchShapes,
  ShapeShard,
  type ShapeFetcher,
} from "./shapes.js";

const makeRide = (overrides: Partial<Ride>): Ride => ({
  mode: "bus",
  code: "test",
  name: "Test line",
  color: "#000000",
  direction: "Test",
  stops: [
    { id: "start", name: "Start", lat: -6.2, lon: 106.8 },
    { id: "end", name: "End", lat: -6.21, lon: 106.81 },
  ],
  seconds: 600,
  walkBefore: 0,
  ...overrides,
});

describe("planner shape lookup", () => {
  it("returns an actual detailed MRT trace in either direction", async () => {
    const outbound = await loadShape(
      makeRide({
        mode: "mrt",
        code: "mrt-north-south",
        name: "MRT Jakarta North–South Line",
        stops: [
          { id: "a", name: "Lebak Bulus", lat: -6.2892957, lon: 106.7749323 },
          { id: "b", name: "Blok M", lat: -6.2444226, lon: 106.7982388 },
          { id: "c", name: "Bundaran HI", lat: -6.1918487, lon: 106.8230619 },
        ],
      }),
      new AbortController().signal,
    );
    expect(outbound.length).toBeGreaterThan(3);
    expect(outbound[0]).toEqual({ lat: -6.2892957, lon: 106.7749323 });
    expect(outbound.at(-1)).toEqual({ lat: -6.1918487, lon: 106.8230619 });

    const inbound = await loadShape(
      makeRide({
        mode: "mrt",
        code: "mrt-north-south",
        stops: [
          { id: "c", name: "Bundaran HI", lat: -6.1918487, lon: 106.8230619 },
          { id: "b", name: "Blok M", lat: -6.2444226, lon: 106.7982388 },
          { id: "a", name: "Lebak Bulus", lat: -6.2892957, lon: 106.7749323 },
        ],
      }),
      new AbortController().signal,
    );
    expect(inbound.length).toBeGreaterThan(3);
    expect(inbound[0]).toEqual({ lat: -6.1918487, lon: 106.8230619 });
    expect(inbound.at(-1)).toEqual({ lat: -6.2892957, lon: 106.7749323 });
  });

  it("uses verified shared track geometry for the Basoetta BNI City–Duri leg", async () => {
    const stops = [
      { id: "airport:bni-city", name: "BNI City", lat: -6.2015938, lon: 106.8197174 },
      { id: "airport:duri", name: "Duri", lat: -6.1565236, lon: 106.8012402 },
      { id: "airport:rawa-buaya", name: "Rawa Buaya", lat: -6.1627563, lon: 106.7227805 },
      {
        id: "airport:bandara-soekarno-hatta",
        name: "Bandara Soekarno-Hatta",
        lat: -6.12728,
        lon: 106.65252,
      },
    ];
    const points = await loadShape(
      makeRide({ mode: "airport", code: "basoetta", stops }),
      new AbortController().signal,
    );
    expect(points[0]).toEqual({ lat: -6.2015938, lon: 106.8197174 });
    expect(points.at(-1)).toEqual({ lat: -6.12728, lon: 106.65252 });
    expect(points.length).toBeGreaterThan(stops.length + 20);
    expect(points.some((point) => Math.abs(point.lon - 106.81079) < 0.0002)).toBe(true);
  });

  it("clips a lazy bus geometry to ordered ride stops", async () => {
    const shard = Schema.decodeUnknownSync(ShapeShard)(
      JSON.parse(
        await readFile(
          new URL("../../public/artifacts/planner/shapes/0.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const geometryId = Object.keys(shard.shapes)[0];
    const encoded = geometryId === undefined ? undefined : shard.shapes[geometryId];
    expect(encoded).toBeDefined();
    if (geometryId === undefined || encoded === undefined) return;
    const points = decodeShapePolyline(encoded);
    expect(points.length).toBeGreaterThan(2);
    const first = points[0];
    const middle = points[Math.floor(points.length / 2)];
    const last = points.at(-1);
    expect(first).toBeDefined();
    expect(middle).toBeDefined();
    expect(last).toBeDefined();
    if (first === undefined || middle === undefined || last === undefined) return;

    let fetchCalls = 0;
    const fetcher: ShapeFetcher = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(shard), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const testRide = makeRide({
      geometryId,
      stops: [
        { id: "first", name: "First", ...first },
        { id: "middle", name: "Middle", ...middle },
        { id: "last", name: "Last", ...last },
      ],
    });
    const loaded = await loadShape(testRide, new AbortController().signal, fetcher);
    const loadedAgain = await loadShape(testRide, new AbortController().signal, fetcher);
    expect(loaded.length).toBeGreaterThan(3);
    expect(loaded[0]).toEqual(first);
    expect(loaded.at(-1)).toEqual(last);
    expect(loadedAgain).toEqual(loaded);
    expect(fetchCalls).toBe(1);
  });

  it("shares an in-flight shard across prefetch and a canceled route selection", async () => {
    const started = Effect.runSync(Deferred.make<void>());
    const response = Effect.runSync(Deferred.make<Response>());
    let fetchCalls = 0;
    const fetcher: ShapeFetcher = async () => {
      fetchCalls++;
      Effect.runSync(Deferred.succeed(started, undefined));
      return Effect.runPromise(Deferred.await(response));
    };
    const shard = Schema.decodeUnknownSync(ShapeShard)(
      JSON.parse(await readFile("public/artifacts/planner/shapes/0.json", "utf8")),
    );
    const geometryId = Object.keys(shard.shapes)[0]!;
    const points = decodeShapePolyline(shard.shapes[geometryId]!);
    const ride = makeRide({
      geometryId,
      stops: [
        { id: "first", name: "First", ...points[0]! },
        { id: "last", name: "Last", ...points.at(-1)! },
      ],
    });
    const previous = new AbortController();
    const stale = loadShape(ride, previous.signal, fetcher);
    await Effect.runPromise(Deferred.await(started));
    const warming = prefetchShapes([ride, ride], fetcher);
    const visible = loadShape(ride, new AbortController().signal, fetcher);
    previous.abort();
    expect(await stale).toHaveLength(2);
    Effect.runSync(Deferred.succeed(response, Response.json(shard)));
    await warming;
    expect((await visible).length).toBeGreaterThan(2);
    expect(fetchCalls).toBe(1);
  });

  it("stops prefetching queued geometry when a new trip replaces the old one", async () => {
    const started = Effect.runSync(Deferred.make<void>());
    const finish = Effect.runSync(Deferred.make<void>());
    const calls = new Set<string>();
    const fetcher: ShapeFetcher = async (url) => {
      calls.add(String(url));
      if (calls.size === 2) Effect.runSync(Deferred.succeed(started, undefined));
      await Effect.runPromise(Deferred.await(finish));
      return new Response(null, { status: 503 });
    };
    const controller = new AbortController();
    const rides = ["a", "b", "c", "d"].map((geometryId) => makeRide({ geometryId }));
    const warming = prefetchShapes(rides, fetcher, controller.signal);
    await Effect.runPromise(Deferred.await(started));
    controller.abort();
    await warming;
    Effect.runSync(Deferred.succeed(finish, undefined));
    expect(calls.size).toBe(2);
  });

  it("falls back to ordered stops when geometry is unavailable", async () => {
    const stops = [
      { id: "first", name: "First", lat: -6.2, lon: 106.8 },
      { id: "last", name: "Last", lat: -6.21, lon: 106.81 },
    ];
    let fetchCalls = 0;
    const fetcher: ShapeFetcher = async () => {
      fetchCalls += 1;
      return new Response(null, { status: 404 });
    };
    const testRide = makeRide({ geometryId: "missing", stops });
    const first = await loadShape(testRide, new AbortController().signal, fetcher);
    const second = await loadShape(testRide, new AbortController().signal, fetcher);
    expect(first).toEqual(stops.map(({ lat, lon }) => ({ lat, lon })));
    expect(second).toEqual(first);
    expect(fetchCalls).toBe(2);
  });
});
