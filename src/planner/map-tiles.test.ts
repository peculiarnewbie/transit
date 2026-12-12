import { readFile } from "node:fs/promises";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";

import { makeTileLoader, regionalArchive } from "./map-tiles.js";

const index = "https://tiles.openfreemap.org/planet";
const manifest = () => Response.json({ tiles: [index + "/test/{z}/{x}/{y}.pbf"] });
const outside = { x: 3257, y: 2118, z: 12 };
const bytes = await readFile("public/artifacts/planner/map/3263-2118.pbf.gz");
const tile = () => new Response(new Uint8Array(bytes));

const regionalTile = { z: 13, x: 6517, y: 4249 };
const regionalBytes = await readFile("test/fixtures/planner/13-6517-4249.pbf.gz");

describe("map tile loading", () => {
  it("loads a regional map from one bounded range and reuses it on return", async () => {
    const calls: unknown[] = [];
    const load = Effect.runSync(
      makeTileLoader(async (url, init) => {
        calls.push([String(url), new Headers(init?.headers).get("Range")]);
        return new Response(new Uint8Array(regionalBytes), { status: 206 });
      }),
    );
    const first = await Effect.runPromise(load(regionalTile));
    expect(first.layers.transportation).toBeDefined();
    expect(await Effect.runPromise(load(regionalTile))).toBe(first);
    expect(calls).toEqual([[regionalArchive, "bytes=10087122-10089678"]]);
  });

  it("aborts a stale range without a fallback request and can load it again", async () => {
    const started = Effect.runSync(Deferred.make<void>());
    const calls: string[] = [];
    let canceled = false;
    const load = Effect.runSync(
      makeTileLoader(async (url, init) => {
        calls.push(String(url));
        if (calls.length > 1) return new Response(new Uint8Array(regionalBytes), { status: 206 });
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            canceled = true;
            reject(new DOMException("Canceled", "AbortError"));
          });
          Effect.runSync(Deferred.succeed(started, undefined));
        });
      }),
    );
    const controller = new AbortController();
    const stale = Effect.runPromiseExit(load(regionalTile), { signal: controller.signal });
    await Effect.runPromise(Deferred.await(started));
    controller.abort();
    expect(Exit.isFailure(await stale)).toBe(true);
    expect(canceled).toBe(true);
    expect(calls).toEqual([regionalArchive]);
    expect((await Effect.runPromise(load(regionalTile))).layers.transportation).toBeDefined();
    expect(calls).toEqual([regionalArchive, regionalArchive]);
  });

  it("discards a full archive response without buffering it and falls back to OpenFreeMap", async () => {
    let canceled = false;
    const calls: string[] = [];
    const load = Effect.runSync(
      makeTileLoader(async (url) => {
        calls.push(String(url));
        if (url === regionalArchive)
          return new Response(
            new ReadableStream({
              cancel: () => {
                canceled = true;
              },
            }),
          );
        return url === index ? manifest() : tile();
      }),
    );
    expect((await Effect.runPromise(load(regionalTile))).layers.transportation).toBeDefined();
    expect(canceled).toBe(true);
    expect(calls).toEqual([regionalArchive, index, index + "/test/13/6517/4249.pbf"]);
  });

  it("allows a queued airport tile to finish on a slow connection", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const response = yield* Deferred.make<Response>();
        const calls: string[] = [];
        const load = yield* makeTileLoader(async (url) => {
          calls.push(String(url));
          if (url === index) return new Response(null, { status: 503 });
          Effect.runSync(Deferred.succeed(started, undefined));
          return Effect.runPromise(Deferred.await(response));
        });
        const pending = yield* Effect.forkChild(load({ x: 3261, y: 2118, z: 12 }));
        yield* Deferred.await(started);
        yield* TestClock.adjust("15 seconds");
        yield* Deferred.succeed(response, tile());
        expect((yield* Fiber.join(pending)).layers.transportation).toBeDefined();
        expect(calls).toEqual(["/artifacts/planner/map/3261-2118.pbf.gz"]);
      }).pipe(Effect.provide(TestClock.layer())),
    ));

  it("shares a single directory even when the first request is canceled mid-lookup", async () => {
    const opened = Effect.runSync(Deferred.make<void>());
    const reply = Effect.runSync(Deferred.make<Response>());
    const calls: string[] = [];
    const load = Effect.runSync(
      makeTileLoader(async (url) => {
        calls.push(String(url));
        if (url !== index) return tile();
        Effect.runSync(Deferred.succeed(opened, undefined));
        return Effect.runPromise(Deferred.await(reply));
      }),
    );
    const first = new AbortController();
    const abandoned = Effect.runPromiseExit(load(outside), { signal: first.signal });
    await Effect.runPromise(Deferred.await(opened));
    const visible = Effect.runPromise(load({ ...outside, y: 2119 }));
    first.abort();
    Effect.runSync(Deferred.succeed(reply, manifest()));
    expect(Exit.isFailure(await abandoned)).toBe(true);
    expect((await visible).layers.transportation).toBeDefined();
    expect((await Effect.runPromise(load(outside))).layers.water).toBeDefined();
    expect(calls).toEqual([
      index,
      index + "/test/12/3257/2119.pbf",
      index + "/test/12/3257/2118.pbf",
    ]);
  });

  it("does not keep failed directory lookups after the bounded retry", async () => {
    let requests = 0;
    const load = Effect.runSync(
      makeTileLoader(async (url) => {
        if (url !== index) return tile();
        requests++;
        return requests <= 2 ? new Response(null, { status: 503 }) : manifest();
      }),
    );
    expect(Exit.isFailure(await Effect.runPromiseExit(load(outside)))).toBe(true);
    expect(requests).toBe(2);
    expect((await Effect.runPromise(load(outside))).layers.transportation).toBeDefined();
    expect(requests).toBe(3);
  });

  it("reads the airport corridor locally without requesting a remote directory", async () => {
    const calls: string[] = [];
    const load = Effect.runSync(
      makeTileLoader(async (url) => {
        calls.push(String(url));
        return tile();
      }),
    );
    await Effect.runPromise(load({ x: 3261, y: 2118, z: 12 }));
    await Effect.runPromise(load({ x: 1630, y: 1059, z: 11 }));
    await Effect.runPromise(load({ x: 815, y: 529, z: 10 }));
    expect(calls).toEqual([
      "/artifacts/planner/map/3261-2118.pbf.gz",
      "/artifacts/planner/map/11-1630-1059.pbf.gz",
      "/artifacts/planner/map/10-815-529.pbf.gz",
    ]);
  });

  it("falls back to the same remote tile after an asset failure and retries a transient error", async () => {
    const calls: string[] = [];
    const load = Effect.runSync(
      makeTileLoader(async (url) => {
        calls.push(String(url));
        if (url === index) return manifest();
        return calls.length < 5 ? new Response(null, { status: 502 }) : tile();
      }),
    );
    const result = await Effect.runPromise(load({ x: 3263, y: 2118, z: 12 }));
    expect(result.layers.transportation).toBeDefined();
    expect(calls).toEqual([
      "/artifacts/planner/map/3263-2118.pbf.gz",
      regionalArchive,
      index,
      index + "/test/12/3263/2118.pbf",
      index + "/test/12/3263/2118.pbf",
    ]);
  });
});
