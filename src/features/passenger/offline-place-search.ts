import { Cache, Effect, Exit, Schema } from "effect";
import { GeographicBounds, PassengerPlaceId } from "../../domain/place/index.js";
import { TransitPlaceId } from "../../discovery/transit/ids.js";
import { Coordinate } from "../../runtime/api-contracts.js";
import type {
  PassengerPlaceSearchResult,
  PlaceSearchResponse,
} from "../../runtime/route-helper-contracts.js";
import { normalizeSearchText, tokenize } from "../../discovery/place/normalize.js";

const indexUrl = "/artifacts/places/offline-search-20260718-v2.json";
const cacheName = "transit-offline-place-search-v2";

const OfflineEntry = Schema.Struct({
  placeId: PassengerPlaceId,
  displayLabel: Schema.String.check(Schema.isNonEmpty()),
  aliases: Schema.Array(Schema.String),
  disambiguatingContext: Schema.String.check(Schema.isNonEmpty()),
  resultKind: Schema.Literals(["Area", "Landmark", "TransitPlace"]),
  representativeLocation: Schema.Struct({ _tag: Schema.Literal("Placed"), ...Coordinate.fields }),
  bounds: Schema.optionalKey(GeographicBounds),
  transitPlaceId: Schema.optionalKey(TransitPlaceId),
});
interface OfflineEntry extends Schema.Schema.Type<typeof OfflineEntry> {}

const OfflineIndex = Schema.Struct({
  schemaVersion: Schema.Literal("1"),
  placesArtifactVersion: Schema.String.check(Schema.isNonEmpty()),
  networkArtifactVersion: Schema.String.check(Schema.isNonEmpty()),
  entries: Schema.Array(OfflineEntry),
});
interface OfflineIndex extends Schema.Schema.Type<typeof OfflineIndex> {}

const readIndex = async (response: Response): Promise<OfflineIndex> => {
  if (!response.ok) throw new Error(`Indeks halte lokal mengembalikan HTTP ${response.status}.`);
  const value: unknown = await response.json();
  return Effect.runPromise(Schema.decodeUnknownEffect(OfflineIndex)(value));
};

const scoreEntry = (entry: OfflineEntry, query: string, queryTokens: ReadonlyArray<string>) => {
  const names = [entry.displayLabel, ...entry.aliases].map(normalizeSearchText);
  if (names.some((name) => name === query)) return 1_000;
  if (names.some((name) => name.startsWith(query))) return 800;
  if (
    names.some((name) => {
      const nameTokens = tokenize(name);
      return queryTokens.every((token) =>
        nameTokens.some((nameToken) => nameToken.startsWith(token)),
      );
    })
  )
    return 600;
  if (names.some((name) => name.includes(query))) return 400;
  return 0;
};

export const mergePlaceResults = (
  local: ReadonlyArray<PassengerPlaceSearchResult>,
  server: ReadonlyArray<PassengerPlaceSearchResult>,
  limit = 8,
): ReadonlyArray<PassengerPlaceSearchResult> => {
  const merged = new Map<string, PassengerPlaceSearchResult>();
  for (const result of server) merged.set(result.placeId, result);
  for (const result of local) {
    const identity = `${normalizeSearchText(result.displayLabel)}|${
      result.representativeLocation._tag === "Placed"
        ? `${result.representativeLocation.latitude.toFixed(5)},${result.representativeLocation.longitude.toFixed(5)}`
        : result.placeId
    }`;
    const duplicate = [...merged.values()].some((candidate) => {
      const candidateIdentity = `${normalizeSearchText(candidate.displayLabel)}|${
        candidate.representativeLocation._tag === "Placed"
          ? `${candidate.representativeLocation.latitude.toFixed(5)},${candidate.representativeLocation.longitude.toFixed(5)}`
          : candidate.placeId
      }`;
      return identity === candidateIdentity;
    });
    if (!duplicate && !merged.has(result.placeId)) merged.set(result.placeId, result);
  }
  return [...merged.values()].slice(0, limit);
};

export const createOfflinePlaceSearch = (
  fetcher: typeof globalThis.fetch = globalThis.fetch,
  cacheStorage: CacheStorage | undefined = typeof globalThis.caches === "undefined"
    ? undefined
    : globalThis.caches,
) => {
  const loaded = Effect.runSync(
    Cache.makeWith(
      () =>
        Effect.tryPromise({
          try: async () => {
            // Browser cache availability is optional. Corrupt persisted data is
            // evicted before fetching a fresh, schema-validated index.
            const cache = await cacheStorage?.open(cacheName).catch(() => undefined);
            const cached = await cache?.match(indexUrl).catch(() => undefined);
            if (cached !== undefined) {
              try {
                return await readIndex(cached);
              } catch {
                await cache?.delete(indexUrl).catch(() => false);
              }
            }
            const response = await fetcher(indexUrl);
            const copy = cache === undefined ? undefined : response.clone();
            const index = await readIndex(response);
            if (copy !== undefined) await cache?.put(indexUrl, copy).catch(() => undefined);
            return index;
          },
          catch: (error) =>
            error instanceof Error ? error : new Error("Indeks halte lokal tidak valid."),
        }),
      { capacity: 1, timeToLive: (exit) => (Exit.isSuccess(exit) ? Infinity : 0) },
    ),
  );
  const load = () => Effect.runPromise(Cache.get(loaded, "index"));

  return {
    warm: async () => {
      await load();
    },
    search: async (text: string): Promise<PlaceSearchResponse> => {
      const index = await load();
      const query = normalizeSearchText(text);
      const queryTokens = tokenize(query);
      const results =
        query.length < 2
          ? []
          : index.entries
              .map((entry) => ({ entry, score: scoreEntry(entry, query, queryTokens) }))
              .filter(({ score }) => score > 0)
              .sort(
                (left, right) =>
                  right.score - left.score ||
                  left.entry.displayLabel.localeCompare(right.entry.displayLabel, "id-ID"),
              )
              .slice(0, 8)
              .map(
                ({ entry, score }): PassengerPlaceSearchResult => ({
                  placeId: entry.placeId,
                  displayLabel: entry.displayLabel,
                  disambiguatingContext: entry.disambiguatingContext,
                  resultKind: entry.resultKind,
                  representativeLocation: entry.representativeLocation,
                  ...(entry.bounds === undefined ? {} : { bounds: entry.bounds }),
                  ...(entry.transitPlaceId === undefined
                    ? {}
                    : { transitPlaceId: entry.transitPlaceId }),
                  matchEvidence: [{ _tag: "Token", tokens: queryTokens }],
                  rankScore: score,
                }),
              );
      return results.length === 0
        ? {
            _tag: "NoMatch",
            placesArtifactVersion: index.placesArtifactVersion,
            networkArtifactVersion: index.networkArtifactVersion,
            queryText: text,
          }
        : {
            _tag: "Matches",
            placesArtifactVersion: index.placesArtifactVersion,
            networkArtifactVersion: index.networkArtifactVersion,
            results,
          };
    },
  };
};
