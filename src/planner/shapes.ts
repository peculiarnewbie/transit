import { Cache, Effect, Exit, Fiber, Schema } from "effect";

import type { Point, Ride } from "./model.js";

/** Versioned payload written by scripts/planner/build-shapes.ts. */
export const ShapeShard = Schema.Struct({
  version: Schema.Literal("transit-planner-shapes-v1"),
  shard: Schema.Int,
  shapes: Schema.Record(Schema.String, Schema.String),
});
export interface ShapeShard extends Schema.Schema.Type<typeof ShapeShard> {}

export class ShapeLoadError extends Schema.TaggedErrorClass<ShapeLoadError>()(
  "PlannerShapes.LoadError",
  {
    operation: Schema.String,
    context: Schema.String,
    reason: Schema.String,
  },
) {}

export const shapeShardCount = 8;
export type ShapeCoordinate = readonly [longitude: number, latitude: number];

const shapeArtifactRoot = "/artifacts/planner/shapes";

/**
 * MRT North–South track, encoded from the OSM ways in the dated rail snapshot.
 * The path runs from Lebak Bulus toward Bundaran HI. `loadShape` clips and
 * reverses it for the actual ordered ride stops.
 */
const mrtNorthSouthPolyline =
  String.fromCharCode(96) +
  "ske@}|sjSkAgBiBmEYaAMk@E]Ms@GaA?kCA{CAw@GiAA{@BaEDkI@uD?m@Eq@SyBA{@?m@Bs@Fk@P}@\\_Ad@w@n@oAl@cA|@cBt@kB`@}Ad@qBn@yCl@}Cn@eDv@kDd@aCTeBJuA@uDDoR@_KBiFGu@Kk@Qi@We@Wa@a@]a@Yi@Ui@Qi@Ik@C}EWwAEyA?cBBcAE]C]C]Ca@G}Ca@yBUmBMiCO}BI_JSw@Ew@KwCi@w@Qw@Q]MqCaAe@Oo@McAS_BYsCi@gASs@Iu@Ga@Cg@?gHDoDDaDDeABmEJgITa@@aAD}GTyBBk@?oCEeDIiAAcA@yA@i@@g@FgAPwCl@mDt@u@Ly@Di@@}@AsESwMk@yAGsBKeEUeGYsEMoMYiGKu@CmAIiGa@uDYw@IkD_@}@KcBGcB?wB?y@?}@?c@CkAI]G{ASaACiJ?cF?iD?cG?oGA}H?aC?cDAwAE{AMwAUuA]mAa@y@]gAo@q@c@e@]g@k@}BsCkGkJoA_BmFiIuEyGoIgOaDsEwBsCiEcGwG_JeDoEmBqCyByCyCcE_D_E{AeBgAcAsAgAsBuAwBkAkEiBqGkCcC}@cBg@m@QwAUiCY}AKyG]mFOsEGcCKeDWeGm@uBU{Fi@aBGwA?{C@yFBgA@i@@iGBqC@}DDoBBcDB";

/**
 * OSM-derived shared track from BNI City to Duri, assembled from relation
 * 15094545 ways in docs/data/jakarta-rail-sources/osm-track-segments.geojson
 * (retrieved 2026-09-26). The airport leg beyond Duri remains stop fallback.
 */
const basoettaBniDuriPolyline =
  "jjzd@uv~jS}C|Uc@fDqAtJGj@Ij@O~@w@zFOv@Wv@]p@g@v@a@b@u@p@w@d@s@ZoM`E_DbAQDiA\\q@Nc@H]DuHf@wA@a@?_@CcAK_BWeB[wFgAc@EoAMeBQe@Ec@EY?_@@eADwCPO?K?qAAK?M?o@DI?eAHM?iBL_@B[@_@@o@@m@@{EVUBYFQDOD[HQBKBuGZmAF_AHi@Hc@H[Ja@P_Aj@wA|@cZrQsJ`GuPfKmC|AmAp@_@R[JaA\\o@Py@Ne@Di@Bs@Da_@z@iHNuBBgABaBH{EHU?aCAk@?{ABgBDgBF`H`@";

const decodePolyline = (encoded: string): readonly Point[] => {
  const points: Point[] = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;
  const read = (): number => {
    let result = 0;
    let shift = 0;
    let byte = 0x20;
    while (byte >= 0x20 && index < encoded.length) {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    }
    const value = result & 1 ? ~(result >> 1) : result >> 1;
    return value;
  };
  while (index < encoded.length) {
    latitude += read();
    longitude += read();
    points.push({ lat: latitude / 100_000, lon: longitude / 100_000 });
  }
  return points;
};

const mrtNorthSouthShape = decodePolyline(mrtNorthSouthPolyline);
const basoettaBniDuriShape = decodePolyline(basoettaBniDuriPolyline);

const fallbackShape = (ride: Ride): readonly Point[] =>
  ride.stops.map(({ lat, lon }) => ({ lat, lon }));

const hashShard = (geometryId: string): number => {
  let hash = 2_166_136_261;
  for (let index = 0; index < geometryId.length; index += 1) {
    hash ^= geometryId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) % shapeShardCount;
};

export type ShapeFetcher = typeof globalThis.fetch;

type ShapeShardCache = Cache.Cache<number, ShapeShard, ShapeLoadError>;

// Each map data source owns at most the eight shards of its current snapshot.
const shapeShardCaches = new WeakMap<ShapeFetcher, ShapeShardCache>();

const readShard = Effect.fn("PlannerShapes.readShard")(function* (
  shard: number,
  fetcher: ShapeFetcher,
) {
  const url = `${shapeArtifactRoot}/${shard}.json`;
  const response = yield* Effect.tryPromise({
    try: () => fetcher(url, { signal: AbortSignal.timeout(20_000), cache: "force-cache" }),
    catch: (cause) =>
      new ShapeLoadError({ operation: "fetch", context: url, reason: String(cause) }),
  });
  if (!response.ok) {
    return yield* Effect.fail(
      new ShapeLoadError({
        operation: "fetch",
        context: url,
        reason: `HTTP ${response.status}`,
      }),
    );
  }
  const payload = yield* Effect.tryPromise({
    try: async () => (await response.json()) as unknown,
    catch: (cause) =>
      new ShapeLoadError({ operation: "decode", context: url, reason: String(cause) }),
  });
  return yield* Schema.decodeUnknownEffect(ShapeShard)(payload).pipe(
    Effect.mapError(
      (cause) => new ShapeLoadError({ operation: "decode", context: url, reason: String(cause) }),
    ),
  );
});

const shapeShardCacheFor = Effect.fn("PlannerShapes.cacheFor")(function* (fetcher: ShapeFetcher) {
  const remembered = shapeShardCaches.get(fetcher);
  if (remembered) return remembered;
  const cache = yield* Cache.makeWith((shard: number) => readShard(shard, fetcher), {
    capacity: shapeShardCount,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "30 minutes" : 0),
  });
  shapeShardCaches.set(fetcher, cache);
  return cache;
});

// An abandoned overlay can stop waiting immediately. Other routes using
// the same shard keep sharing the original, independently bounded download.
const readCachedShard = Effect.fn("PlannerShapes.readCachedShard")(function* (
  shard: number,
  fetcher: ShapeFetcher,
) {
  const cache = yield* shapeShardCacheFor(fetcher);
  const lookup = yield* Cache.get(cache, shard).pipe(Effect.forkDetach({ startImmediately: true }));
  return yield* Fiber.join(lookup);
});

const distanceMeters = (left: Point, right: Point): number =>
  Math.hypot((left.lat - right.lat) * 111_195, (left.lon - right.lon) * 110_545);

interface ClippedShape {
  readonly points: readonly Point[];
  readonly score: number;
}

/** Match stops monotonically to a route shape, retaining repeated loop occurrences. */
const clipInDirection = (
  shape: readonly Point[],
  stops: readonly Point[],
): ClippedShape | undefined => {
  if (shape.length < 2 || stops.length < 2) return undefined;
  const indices: number[] = [];
  let cursor = 0;
  let score = 0;
  for (const stop of stops) {
    let bestIndex = -1;
    let bestDistance = Infinity;
    for (let index = cursor; index < shape.length; index += 1) {
      const distance = distanceMeters(shape[index]!, stop);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestIndex < 0 || bestDistance > 1_200) return undefined;
    indices.push(bestIndex);
    cursor = bestIndex;
    score += bestDistance;
  }
  const first = indices[0];
  const last = indices.at(-1);
  if (first === undefined || last === undefined || last < first) return undefined;
  const points = shape.slice(first, last + 1);
  const start = stops[0];
  const end = stops.at(-1);
  if (start !== undefined && (points[0]?.lat !== start.lat || points[0]?.lon !== start.lon))
    points.unshift(start);
  if (end !== undefined && (points.at(-1)?.lat !== end.lat || points.at(-1)?.lon !== end.lon))
    points.push(end);
  return { points, score };
};

const clipShape = (
  shape: readonly Point[],
  stops: readonly Point[],
): readonly Point[] | undefined => {
  const forward = clipInDirection(shape, stops);
  const reverse = clipInDirection([...shape].reverse(), stops);
  if (forward === undefined) return reverse?.points;
  if (reverse === undefined || forward.score <= reverse.score) return forward.points;
  return reverse.points;
};

const clipBasoettaSharedTrack = (ride: Ride): readonly Point[] | undefined => {
  if (ride.code !== "basoetta") return undefined;
  const stops = fallbackShape(ride);
  const bni = ride.stops.findIndex((stop) => stop.id === "airport:bni-city");
  const duri = ride.stops.findIndex((stop) => stop.id === "airport:duri");
  if (bni < 0 || duri < 0 || bni === duri) return undefined;
  const first = Math.min(bni, duri);
  const last = Math.max(bni, duri);
  const shared = clipShape(basoettaBniDuriShape, stops.slice(first, last + 1));
  if (shared === undefined) return undefined;
  return [...stops.slice(0, first), ...shared, ...stops.slice(last + 1)];
};

const staticShape = (ride: Ride): readonly Point[] | undefined => {
  if (ride.mode === "mrt") return mrtNorthSouthShape;
  return clipBasoettaSharedTrack(ride);
};

/**
 * Load a route trace on demand. Only the shard containing a bus geometry is
 * fetched. Unknown, stale, or malformed geometry falls back to the ordered
 * stop coordinates, which still gives the map a truthful line for the ride.
 */
const loadShapeEffect = Effect.fn("PlannerShapes.loadShape")(function* (
  ride: Ride,
  signal: AbortSignal,
  fetcher: ShapeFetcher,
) {
  const stops = fallbackShape(ride);
  if (stops.length < 2) return stops;
  const embedded = staticShape(ride);
  if (embedded !== undefined) return clipShape(embedded, stops) ?? stops;
  const geometryId = ride.geometryId;
  if (geometryId === undefined || signal.aborted) return stops;
  const shard = yield* readCachedShard(hashShard(geometryId), fetcher);
  if (signal.aborted) return stops;
  const encoded = shard?.shapes[geometryId];
  if (encoded === undefined) return stops;
  const shape = decodePolyline(encoded);
  return clipShape(shape, stops) ?? stops;
});

export const loadShape = async (
  ride: Ride,
  signal: AbortSignal,
  fetcher: ShapeFetcher = globalThis.fetch,
): Promise<readonly Point[]> =>
  Effect.runPromise(loadShapeEffect(ride, signal, fetcher), { signal }).catch(() =>
    fallbackShape(ride),
  );

const prefetchShapesEffect = Effect.fn("PlannerShapes.prefetchShapes")(function* (
  rides: readonly Ride[],
  fetcher: ShapeFetcher,
) {
  const shards = new Set<number>();
  for (const ride of rides) {
    if (ride.geometryId !== undefined) shards.add(hashShard(ride.geometryId));
  }
  if (shards.size === 0) return;

  // Stop scheduling work as soon as the comparison changes. Preserve a
  // download already shared with another route or the selected overlay.
  yield* Effect.forEach(
    shards,
    (shard) => readCachedShard(shard, fetcher).pipe(Effect.catch(() => Effect.void)),
    { concurrency: 2, discard: true },
  );
});

/** Only warm the first options. Failures can retry when the user chooses a route. */
export const prefetchShapes = async (
  rides: readonly Ride[],
  fetcher: ShapeFetcher = globalThis.fetch,
  signal?: AbortSignal,
): Promise<void> => {
  await Effect.runPromise(prefetchShapesEffect(rides, fetcher), { signal }).catch(() => undefined);
};

export const decodeShapePolyline = decodePolyline;
