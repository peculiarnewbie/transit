import { createHash } from "node:crypto";

import { Context, Deferred, Effect, Layer, Option, Schema } from "effect";

import { PassengerGuideAlternative } from "./route-helper-contracts.js";

/**
 * Route-guide results are a pure function of the resolved search input
 * (artifact versions, policy, candidate places and distances), so they can be
 * cached without invalidation: a new artifact or policy is a new key.
 *
 * Two tiers: an LRU in isolate memory, and an optional colo-wide shared tier
 * (the Workers Cache API) that survives isolate recycling.
 */

export const CachedGuide = Schema.TaggedUnion({
  GuidesFound: {
    alternatives: Schema.Array(PassengerGuideAlternative).check(Schema.isNonEmpty()),
  },
  NoTopologicalRoute: { reason: Schema.String.check(Schema.isNonEmpty()) },
  InvalidCandidateSet: { reason: Schema.String.check(Schema.isNonEmpty()) },
});
export type CachedGuide = typeof CachedGuide.Type;

/** Structural subset of the Workers Cache API (`caches.default`). */
export interface SharedResponseCache {
  readonly match: (request: Request) => Promise<Response | undefined>;
  readonly put: (request: Request, response: Response) => Promise<void>;
}

export interface Options {
  /** Entries kept in isolate memory; least recently used are evicted. 0 disables. */
  readonly memoryEntries: number;
  /** Colo-wide tier shared by isolates, e.g. `caches.default`. */
  readonly shared?: SharedResponseCache;
  /** Origin under which shared entries are keyed (the deployment's own origin). */
  readonly sharedKeyOrigin?: string;
  readonly sharedMaxAgeSeconds?: number;
}

export const defaultOptions: Options = { memoryEntries: 512 };

export type CacheSource = "memory" | "shared" | "computed";

export interface CacheStats {
  readonly memoryHits: number;
  readonly sharedHits: number;
  readonly computed: number;
  readonly joinedInFlight: number;
  readonly memoryEntries: number;
}

export interface Interface {
  /**
   * Return the cached value for `key`, or run `compute` once and store it.
   * Concurrent callers with the same key share one computation.
   */
  readonly getOrCompute: <E, R>(
    key: string,
    compute: Effect.Effect<CachedGuide, E, R>,
  ) => Effect.Effect<{ readonly value: CachedGuide; readonly source: CacheSource }, E, R>;
  readonly stats: () => CacheStats;
}

export class Service extends Context.Service<Service, Interface>()("@transit/GuideResultCache") {}

/** Canonical JSON: object keys sorted recursively, so equal inputs hash equally. */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

export const cacheKeyFor = (input: unknown): string =>
  createHash("sha256").update(canonicalJson(input)).digest("hex");

const decodeCached = Schema.decodeUnknownEffect(CachedGuide);
const encodeCached = Schema.encodeUnknownEffect(CachedGuide);

export const make = (options: Options): Interface => {
  const memory = new Map<string, CachedGuide>();
  const inFlight = new Map<string, Deferred.Deferred<Option.Option<CachedGuide>>>();
  let memoryHits = 0;
  let sharedHits = 0;
  let computed = 0;
  let joinedInFlight = 0;

  const remember = (key: string, value: CachedGuide) => {
    if (options.memoryEntries <= 0) return;
    memory.delete(key);
    memory.set(key, value);
    while (memory.size > options.memoryEntries) memory.delete(memory.keys().next().value!);
  };

  const sharedRequest = (key: string) =>
    new Request(
      new URL(`/__cache/route-guide/v1/${key}`, options.sharedKeyOrigin ?? "https://cache.invalid"),
    );

  // Shared-tier failures degrade to a miss: the cache must never fail a guide.
  const readShared = (key: string) =>
    options.shared === undefined
      ? Effect.succeed(undefined)
      : Effect.tryPromise(async () => {
          const response = await options.shared!.match(sharedRequest(key));
          return response === undefined ? undefined : ((await response.json()) as unknown);
        }).pipe(
          Effect.flatMap((json) =>
            json === undefined ? Effect.succeed(undefined) : decodeCached(json),
          ),
          Effect.catch(() => Effect.succeed(undefined)),
        );

  const writeShared = (key: string, value: CachedGuide) =>
    options.shared === undefined
      ? Effect.void
      : encodeCached(value).pipe(
          Effect.flatMap((encoded) =>
            Effect.tryPromise(() =>
              options.shared!.put(
                sharedRequest(key),
                new Response(JSON.stringify(encoded), {
                  headers: {
                    "content-type": "application/json",
                    "cache-control": `public, max-age=${options.sharedMaxAgeSeconds ?? 86_400}`,
                  },
                }),
              ),
            ),
          ),
          Effect.catch(() => Effect.void),
        );

  const getOrCompute: Interface["getOrCompute"] = (key, compute) =>
    Effect.gen(function* () {
      const remembered = memory.get(key);
      if (remembered !== undefined) {
        memoryHits += 1;
        remember(key, remembered);
        return { value: remembered, source: "memory" as const };
      }
      const pending = inFlight.get(key);
      if (pending !== undefined) {
        const joined = yield* Deferred.await(pending);
        if (Option.isSome(joined)) {
          joinedInFlight += 1;
          return { value: joined.value, source: "memory" as const };
        }
      }

      const deferred = yield* Deferred.make<Option.Option<CachedGuide>>();
      inFlight.set(key, deferred);
      return yield* Effect.gen(function* () {
        const shared = yield* readShared(key);
        if (shared !== undefined) {
          sharedHits += 1;
          remember(key, shared);
          yield* Deferred.succeed(deferred, Option.some(shared));
          return { value: shared, source: "shared" as const };
        }
        const value = yield* compute;
        computed += 1;
        remember(key, value);
        yield* Deferred.succeed(deferred, Option.some(value));
        yield* writeShared(key, value);
        return { value, source: "computed" as const };
      }).pipe(
        // Waiters recompute on failure or interruption rather than inherit it.
        Effect.onExit(() =>
          Effect.andThen(Deferred.succeed(deferred, Option.none()), () =>
            Effect.sync(() => {
              if (inFlight.get(key) === deferred) inFlight.delete(key);
            }),
          ),
        ),
      );
    });

  return {
    getOrCompute,
    stats: () => ({
      memoryHits,
      sharedHits,
      computed,
      joinedInFlight,
      memoryEntries: memory.size,
    }),
  };
};

export const layer = (options: Options = defaultOptions) =>
  Layer.sync(Service, () => Service.of(make(options)));

export * as GuideResultCache from "./guide-result-cache.js";
