import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Schema } from "effect";

import { GeometrySidecar } from "../../src/domain/transit/geometry.js";
import { BusNetwork } from "../../src/planner/bus-data.js";
import { ShapeShard, shapeShardCount } from "../../src/planner/shapes.js";

const version = "transit-planner-shapes-v1" as const;

export class ShapeBuildError extends Schema.TaggedErrorClass<ShapeBuildError>()(
  "PlannerShapes.BuildError",
  {
    operation: Schema.String,
    context: Schema.String,
    reason: Schema.String,
  },
) {}

const simplify = (coordinates: ReadonlyArray<readonly [number, number]>) => {
  const first = coordinates[0];
  if (first === undefined) return [] as const;
  const output: Array<readonly [number, number]> = [first];
  let previous = first;
  for (const coordinate of coordinates.slice(1, -1)) {
    const longitudeDelta = coordinate[0] - previous[0];
    const latitudeDelta = coordinate[1] - previous[1];
    if (longitudeDelta * longitudeDelta + latitudeDelta * latitudeDelta < 0.00012 ** 2) continue;
    output.push(coordinate);
    previous = coordinate;
  }
  const last = coordinates.at(-1);
  if (last !== undefined && (last[0] !== previous[0] || last[1] !== previous[1])) output.push(last);
  return output;
};

/** Encode latitude/longitude pairs with the Google polyline integer format. */
const encodePolyline = (coordinates: ReadonlyArray<readonly [number, number]>): string => {
  let previousLatitude = 0;
  let previousLongitude = 0;
  let output = "";
  const append = (value: number) => {
    let encoded = Math.round(value) << 1;
    if (encoded < 0) encoded = ~encoded;
    while (encoded >= 0x20) {
      output += String.fromCharCode((0x20 | (encoded & 0x1f)) + 63);
      encoded >>= 5;
    }
    output += String.fromCharCode(encoded + 63);
  };
  for (const [longitude, latitude] of coordinates) {
    const nextLatitude = Math.round(latitude * 100_000);
    const nextLongitude = Math.round(longitude * 100_000);
    append(nextLatitude - previousLatitude);
    append(nextLongitude - previousLongitude);
    previousLatitude = nextLatitude;
    previousLongitude = nextLongitude;
  }
  return output;
};

const hashShard = (geometryId: string): number => {
  let hash = 2_166_136_261;
  for (let index = 0; index < geometryId.length; index += 1) {
    hash ^= geometryId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) % shapeShardCount;
};

const readJson = Effect.fn("PlannerShapes.readJson")(function* (path: string) {
  const bytes = yield* Effect.tryPromise({
    try: () => readFile(path),
    catch: (error) =>
      new ShapeBuildError({ operation: "read", context: path, reason: String(error) }),
  });
  return yield* Effect.try({
    try: () => JSON.parse(bytes.toString("utf8")) as unknown,
    catch: (error) =>
      new ShapeBuildError({ operation: "parse", context: path, reason: String(error) }),
  });
});

export const buildShapeArtifacts = Effect.fn("PlannerShapes.build")(function* (input: {
  readonly busPath: string;
  readonly geometryPath: string;
  readonly outputDirectory: string;
}) {
  const bus = yield* Schema.decodeUnknownEffect(BusNetwork)(yield* readJson(input.busPath)).pipe(
    Effect.mapError(
      (error) =>
        new ShapeBuildError({ operation: "decode", context: input.busPath, reason: String(error) }),
    ),
  );
  const geometry = yield* Schema.decodeUnknownEffect(GeometrySidecar)(
    yield* readJson(input.geometryPath),
  ).pipe(
    Effect.mapError(
      (error) =>
        new ShapeBuildError({
          operation: "decode",
          context: input.geometryPath,
          reason: String(error),
        }),
    ),
  );

  const ids = [
    ...new Set(
      bus.lines.flatMap((line) =>
        line.patterns.flatMap((pattern) =>
          pattern.geometryId === undefined ? [] : [pattern.geometryId],
        ),
      ),
    ),
  ].sort((left, right) => left.localeCompare(right));
  const sourceById = new Map<string, (typeof geometry.geometries)[number]["coordinates"]>(
    geometry.geometries.map((entry): readonly [string, (typeof entry)["coordinates"]] => [
      entry.id,
      entry.coordinates,
    ]),
  );
  const shards = Array.from({ length: shapeShardCount }, () => ({}) as Record<string, string>);
  const missing: string[] = [];
  for (const id of ids) {
    const coordinates = sourceById.get(id);
    if (coordinates === undefined) {
      missing.push(id);
      continue;
    }
    const simplified = simplify(coordinates);
    if (simplified.length < 2) {
      missing.push(id);
      continue;
    }
    const shard = shards[hashShard(id)];
    if (shard === undefined) throw new Error(`Missing shape shard for ${id}`);
    shard[id] = encodePolyline(simplified);
  }

  yield* Effect.tryPromise({
    try: async () => {
      await mkdir(input.outputDirectory, { recursive: true });
      await Promise.all(
        shards.map((shapes, shard) => {
          const payload = Schema.decodeUnknownSync(ShapeShard)({ version, shard, shapes });
          return writeFile(
            join(input.outputDirectory, `${shard}.json`),
            `${JSON.stringify(payload)}\n`,
            "utf8",
          );
        }),
      );
      await writeFile(
        join(input.outputDirectory, "manifest.json"),
        `${JSON.stringify({ version, shardCount: shapeShardCount, shapeCount: ids.length - missing.length, missing })}\n`,
        "utf8",
      );
    },
    catch: (error) =>
      new ShapeBuildError({
        operation: "write",
        context: input.outputDirectory,
        reason: String(error),
      }),
  });
  return { version, shapeCount: ids.length - missing.length, missing, shardCount: shapeShardCount };
});

const run = Effect.gen(function* () {
  return yield* buildShapeArtifacts({
    busPath: process.argv[2] ?? "public/artifacts/planner/bus.json",
    geometryPath:
      process.argv[3] ?? "public/artifacts/bus-transjakarta-20260630-v2.network.geometry.json",
    outputDirectory: process.argv[4] ?? "public/artifacts/planner/shapes",
  });
});

if (process.argv[1]?.endsWith("build-shapes.ts")) {
  Effect.runPromise(run)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
