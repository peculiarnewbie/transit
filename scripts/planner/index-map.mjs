// Build the small client-side directory from the exact object uploaded to R2.
// A different archive has different byte offsets, even for the same bounds.
import { open, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { Effect, Schema } from "effect";
import { bytesToHeader, Compression, TileType } from "pmtiles";

class MapIndexError extends Schema.TaggedErrorClass()("PlannerMap.IndexError", {
  operation: Schema.String,
  source: Schema.String,
  cause: Schema.Defect(),
}) {}

const build = Effect.fn("PlannerMap.index")(function* (path) {
  const key = yield* Schema.decodeUnknownEffect(
    Schema.String.check(Schema.isPattern(/^jabodetabek-[a-z0-9-]+\.pmtiles$/)),
  )(basename(path));
  yield* Effect.tryPromise({
    try: async () => {
      const file = await open(path);
      try {
        const buffer = new Uint8Array(16_384);
        const { bytesRead } = await file.read(buffer);
        const header = bytesToHeader(buffer.buffer);
        const end = header.rootDirectoryOffset + header.rootDirectoryLength;
        if (
          header.specVersion !== 3 ||
          header.tileType !== TileType.Mvt ||
          header.tileCompression !== Compression.Gzip ||
          header.minZoom !== 8 ||
          header.maxZoom !== 14 ||
          header.leafDirectoryLength !== 0 ||
          end > bytesRead
        )
          throw new Error("Expected a z8–14 vector archive with a single root directory");
        const directory = Buffer.from(buffer.subarray(0, end)).toString("base64");
        await writeFile(
          "src/planner/map-index.json",
          JSON.stringify({ key, directory }, null, 2) + "\n",
        );
      } finally {
        await file.close();
      }
    },
    catch: (cause) =>
      new MapIndexError({ operation: "index PMTiles archive", source: path, cause }),
  });
});

await Effect.runPromise(build(process.argv[2] ?? ""));
