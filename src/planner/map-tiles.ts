import { VectorTile } from "@mapbox/vector-tile";
import { Cache, Effect, Exit, Schedule, Schema } from "effect";
import Pbf from "pbf";

import { isBundledTile } from "./local-map.js";

const tileIndex = "https://tiles.openfreemap.org/planet";
const tileJson = Schema.Struct({
  tiles: Schema.NonEmptyArray(
    Schema.String.check(Schema.isPattern(/^https:\/\/tiles\.openfreemap\.org\//)),
  ),
});

class MapError extends Schema.TaggedErrorClass<MapError>()("MapError", {
  operation: Schema.String,
  url: Schema.String,
  cause: Schema.Defect(),
}) {}

type Fetcher = typeof globalThis.fetch;
type Tile = { readonly x: number; readonly y: number; readonly z: number };

const readIndex = Effect.fn("Basemap.readIndex")(function* (fetcher: Fetcher, url: string) {
  // The directory belongs to the map. Give it its own deadline, independent
  // of the lifetime of whichever tile requested it first.
  const raw = yield* Effect.tryPromise({
    try: async () => {
      const response = await fetcher(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
    catch: (cause) => new MapError({ operation: "read tile index", url, cause }),
  });
  const manifest = yield* Schema.decodeUnknownEffect(tileJson)(raw).pipe(
    Effect.mapError((cause) => new MapError({ operation: "decode tile index", url, cause })),
  );
  return manifest.tiles[0];
});

const readTile = Effect.fn("Basemap.readTile")((fetcher: Fetcher, url: string, timeoutMs: number) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetcher(url, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      // Asset hosts may unwrap gzip with Content-Encoding or serve it as-is.
      if (bytes[0] === 31 && bytes[1] === 139) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        return new VectorTile(new Pbf(new Uint8Array(await new Response(stream).arrayBuffer())));
      }
      return new VectorTile(new Pbf(bytes));
    },
    catch: (cause) => new MapError({ operation: "read vector tile", url, cause }),
  }).pipe(Effect.timeout(timeoutMs)),
);

export const makeTileLoader = Effect.fn("Basemap.makeTileLoader")(function* (
  fetcher: Fetcher = globalThis.fetch,
) {
  const manifests = yield* Cache.makeWith(
    (url: string) => readIndex(fetcher, url).pipe(Effect.retry(Schedule.recurs(1))),
    {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 hour" : 0),
    },
  );
  const remote = Effect.fn("Basemap.remote")(function* ({ x, y, z }: Tile) {
    // Unloading a tile must not cancel the shared lookup for the entire layer.
    // Only this short, bounded lookup is protected. The PBF stays cancellable.
    const template = yield* Effect.uninterruptible(Cache.get(manifests, tileIndex));
    const url = template
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y));
    return yield* readTile(fetcher, url, 20_000).pipe(Effect.retry(Schedule.recurs(1)));
  });
  return Effect.fn("Basemap.loadTile")(function* (tile: Tile) {
    const { x, y, z } = tile;
    if (!isBundledTile(x, y, z)) return yield* remote(tile);
    // The airport overview can queue 25 tiles on a single connection.
    // Keep pending downloads alive while visible. Tile unload still cancels them.
    return yield* readTile(fetcher, `/artifacts/planner/map/${x}-${y}.pbf.gz`, 45_000).pipe(
      Effect.catch(() => remote(tile)),
    );
  });
});
