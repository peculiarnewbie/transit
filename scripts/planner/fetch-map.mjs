// Optional refresh of central Jakarta map tiles. Source tile bytes are
// unchanged apart from transport compression. Attribution is shown on the map.
import { mkdir, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import { Effect, Schema } from "effect";
import Pbf from "pbf";

const root = "public/artifacts/planner/map";
const tileIndex = "https://tiles.openfreemap.org/planet";
const tileZoom = 12;
const xRange = [3260, 3264];
const yRange = [2116, 2120];
const TileJson = Schema.Struct({
  tiles: Schema.NonEmptyArray(
    Schema.String.check(Schema.isPattern(/^https:\/\/tiles\.openfreemap\.org\//)),
  ),
});

class MapBuildError extends Schema.TaggedErrorClass()("PlannerMap.BuildError", {
  operation: Schema.String,
  source: Schema.String,
  cause: Schema.Defect(),
}) {}

const read = Effect.fn("PlannerMap.read")((url, decode) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return decode(response);
    },
    catch: (cause) => new MapBuildError({ operation: "read map source", source: url, cause }),
  }),
);

const refresh = Effect.fn("PlannerMap.refresh")(function* () {
  const { tiles } = yield* Schema.decodeUnknownEffect(TileJson)(
    yield* read(tileIndex, (r) => r.json()),
  );
  for (let x = xRange[0]; x <= xRange[1]; x += 1) {
    for (let y = yRange[0]; y <= yRange[1]; y += 1) {
      const url = tiles[0]
        .replace("{z}", String(tileZoom))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
      const bytes = yield* read(url, async (response) => {
        const data = new Uint8Array(await response.arrayBuffer());
        // Keep water and airport-edge tiles even when they have no road layer.
        // Leaflet requests the complete rectangular set while fitting a trip.
        new VectorTile(new Pbf(data));
        return data;
      });
      yield* Effect.tryPromise({
        try: async () => {
          await mkdir(root, { recursive: true });
          await writeFile(`${root}/${x}-${y}.pbf.gz`, gzipSync(bytes));
        },
        catch: (cause) =>
          new MapBuildError({ operation: "write compressed tile", source: url, cause }),
      });
      console.log(url);
    }
  }
});
await Effect.runPromise(refresh());
