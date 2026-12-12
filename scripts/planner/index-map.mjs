// Build the small client-side directory from the exact object uploaded to R2.
// A different archive has different byte offsets, even for the same bounds.
import { mkdir, open, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { gzipSync } from "node:zlib";
import { Effect, Schema } from "effect";
import { bytesToHeader, Compression, PMTiles, TileType } from "pmtiles";
import { renderOverview } from "./render-overview.mjs";

const localMapRoot = "public/artifacts/planner/map";
const parentTiles = [
  { z: 10, x: [815, 816], y: [529, 530] },
  { z: 11, x: [1630, 1632], y: [1058, 1060] },
];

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

        // Keep the common overview local too. The existing z12 files are
        // intentionally left untouched. Parent filenames include zoom so a
        // z10 tile can never collide with a z12 tile sharing its coordinates.
        const source = {
          getKey: () => path,
          async getBytes(offset, length) {
            const data = new Uint8Array(length);
            let read = 0;
            while (read < length) {
              const result = await file.read(data, read, length - read, offset + read);
              if (result.bytesRead === 0) throw new Error("Unexpected end of PMTiles archive");
              read += result.bytesRead;
            }
            return { data: data.buffer };
          },
        };
        const archive = new PMTiles(source);
        await archive.getHeader();
        await mkdir(localMapRoot, { recursive: true });
        for (const { z, x, y } of parentTiles) {
          for (let column = x[0]; column <= x[1]; column += 1) {
            for (let row = y[0]; row <= y[1]; row += 1) {
              const tile = await archive.getZxy(z, column, row);
              if (!tile) throw new Error(`Missing PMTiles tile ${z}/${column}/${row}`);
              await writeFile(
                `${localMapRoot}/${z}-${column}-${row}.pbf.gz`,
                gzipSync(new Uint8Array(tile.data)),
              );
            }
          }
        }
        await renderOverview(archive, `${localMapRoot}/overview.webp`);
      } finally {
        await file.close();
      }
    },
    catch: (cause) =>
      new MapIndexError({ operation: "index PMTiles archive", source: path, cause }),
  });
});

await Effect.runPromise(build(process.argv[2] ?? ""));
