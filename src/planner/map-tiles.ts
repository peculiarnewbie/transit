import { VectorTile } from "@mapbox/vector-tile";
import { Cache, Effect, Exit, Schedule, Schema } from "effect";
import Pbf from "pbf";
import { PMTiles } from "pmtiles";

import { bundledTilePath, isBundledTile } from "./local-map.js";
import regionalIndex from "./map-index.json";

export const regionalArchive = `https://transit-maps.peculiarnewbie.com/${regionalIndex.key}`;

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

// The entire PMTiles directory fits in the lazy map chunk. The first network
// request can go straight to the compressed vector tile, even on a cold visit.
const makeArchive = (fetcher: Fetcher) =>
  new PMTiles({
    getKey: () => regionalArchive,
    async getBytes(offset, length, signal) {
      if (offset === 0)
        return {
          data: Uint8Array.from(atob(regionalIndex.directory), (c) => c.charCodeAt(0)).buffer,
        };
      const deadline = AbortSignal.timeout(6000);
      const response = await fetcher(regionalArchive, {
        headers: { Range: `bytes=${offset}-${offset + length - 1}` },
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      // Avoid reading the entire region if an intermediary strips Range.
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new Error(`Expected a byte range, received HTTP ${response.status}`);
      }
      const data = await response.arrayBuffer();
      if (data.byteLength !== length) throw new Error("Incomplete map range");
      return { data };
    },
  });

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
  const archive = makeArchive(fetcher);
  const regional = Effect.fn("Basemap.regional")(function* ({ x, y, z }: Tile) {
    return yield* Effect.tryPromise({
      try: async (signal) => {
        const result = await archive.getZxy(z, x, y, signal);
        if (!result) throw new Error("Tile absent from regional archive");
        return new VectorTile(new Pbf(new Uint8Array(result.data)));
      },
      catch: (cause) =>
        new MapError({
          operation: `read regional tile ${z}/${x}/${y}`,
          url: regionalArchive,
          cause,
        }),
    });
  });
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
  const download = Effect.fn("Basemap.download")(function* (tile: Tile) {
    const { x, y, z } = tile;
    const nearby = regional(tile).pipe(Effect.catch(() => remote(tile)));
    if (!isBundledTile(x, y, z)) return yield* nearby;
    // Keep slow downloads alive only while visible. Unloading interrupts the
    // Effect, so an abandoned tile never proceeds to the fallback sources.
    return yield* readTile(
      fetcher,
      `/artifacts/planner/map/${bundledTilePath(x, y, z)}`,
      20_000,
    ).pipe(Effect.catch(() => nearby));
  });
  // Keep a few recent viewports. Only cache completed reads, never aborted
  // requests or failures. Panning back can repaint without another network trip.
  const recent = new Map<string, VectorTile>();
  return Effect.fn("Basemap.loadTile")(function* (tile: Tile) {
    const key = `${tile.z}/${tile.x}/${tile.y}`;
    const data = recent.get(key) ?? (yield* download(tile));
    recent.delete(key);
    recent.set(key, data);
    if (recent.size > 24) recent.delete(recent.keys().next().value!);
    return data;
  });
});
