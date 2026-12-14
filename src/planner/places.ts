import { Effect, Schema } from "effect";

import { airportStation } from "./airport.js";
import { GeocodeResponse, type GeocodeHit } from "../geocoder/contracts.js";
import { compactSearchText, normalizeSearchText, tokenize } from "../discovery/place/normalize.js";

/** The small place shape consumed by the passenger planner. */
export interface PlannerPlace {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly detail: string;
}

/**
 * A planner stop is deliberately smaller than the route-guide model. Keeping
 * this boundary small lets the planner use rail and bus snapshots together in
 * the browser. Optional fields let callers preserve operator identity and
 * reviewed aliases without widening the result contract.
 */
export interface PlannerStop {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly aliases?: readonly string[];
  readonly detail?: string;
  readonly mode?: string;
  readonly operator?: string;
}

export interface PlannerSearchOptions {
  /** Injectable for tests and embedders that own their HTTP client. */
  readonly fetcher?: typeof globalThis.fetch;
  readonly geocoderTimeoutMs?: number;
  /** Optional debounce for the remote enhancement. Local results stay immediate. */
  readonly remoteDelayMs?: number;
  /** The last completed result in this field, used only during the network lookup. */
  readonly previous?: readonly PlannerPlace[];
  /** Called synchronously with local choices before an optional network lookup. */
  readonly onLocal?: (places: readonly PlannerPlace[]) => void;
}

interface Coordinate {
  readonly lat: number;
  readonly lon: number;
}

type PlaceSource = "stop" | "landmark" | "geocoder" | "coordinate";

interface RankedPlace {
  readonly place: PlannerPlace;
  readonly score: number;
  readonly source: PlaceSource;
  readonly operator?: string;
  readonly distanceMeters?: number;
}

// Reuse these two forms for every keystroke instead of splitting and
// compacting tens of thousands of names on each lookup.
const indexName = (text: string) => ({ text, compact: compactSearchText(text) });
type IndexedName = ReturnType<typeof indexName>;

interface IndexedStop extends PlannerStop {
  readonly names: ReadonlyArray<IndexedName>;
  readonly operatorKey: string;
}

interface OfflineLandmark {
  readonly id: string;
  readonly name: string;
  readonly aliases: ReadonlyArray<string>;
  readonly lat: number;
  readonly lon: number;
  readonly detail: string;
}

interface IndexedLandmark extends OfflineLandmark {
  readonly names: ReadonlyArray<IndexedName>;
}

const RESULT_LIMIT = 8;
const GEOCODER_LIMIT = 8;
const DEFAULT_GEOCODER_TIMEOUT_MS = 3_000;
const STOP_DEDUPE_RADIUS_METERS = 300;

/*
 * Passenger-facing names used in Jakarta and its rail network. The route
 * snapshots contain the operator's canonical name, while people often type
 * the neighbourhood, an abbreviation, or an older station name.
 *
 * Kebayoran is intentionally absent. "Kebayoran Lama" and "Kebayoran Baru"
 * are separate places and must remain separately searchable.
 */
const ALIAS_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ["bundaran hi", "bundaran hotel indonesia", "hotel indonesia", "h i"],
  ["jakarta kota", "stasiun kota", "kota", "beos"],
  ["dukuh atas", "dukuh atas bni", "dukuh atas 2"],
  ["tanah abang", "tanahabang"],
  ["pasar senen", "senen"],
  ["blok m", "blok m plaza"],
  ["lebak bulus", "lebak bulus grab"],
  ["kampung melayu", "kp melayu", "kp. melayu"],
  ["pondok indah", "pondok indah mall", "pim"],
  ["manggarai", "stasiun manggarai"],
  ["grogol", "grogol reformasi"],
  ["semanggi", "semanggi interchange"],
  ["fatmawati", "fatmawati indomaret"],
  ["jakarta international stadium", "jis"],
  [
    "stasiun bandara soekarno hatta",
    "bandara soekarno hatta",
    "cgk",
    "soetta",
    "bandara soetta",
    "soekarno hatta",
    "soekarno hatta airport",
    "airport",
  ],
  ["soekarno hatta terminal 1", "terminal 1", "cgk terminal 1", "terminal 1 soekarno hatta", "t1"],
  ["soekarno hatta terminal 2", "terminal 2", "cgk terminal 2", "terminal 2 soekarno hatta", "t2"],
  ["soekarno hatta terminal 3", "terminal 3", "cgk terminal 3", "terminal 3 soekarno hatta", "t3"],
];

const aliasToGroup = new Map<string, ReadonlyArray<string>>();
for (const group of ALIAS_GROUPS) {
  const normalized = group.map(normalizeSearchText).filter((value) => value !== "");
  for (const value of normalized) aliasToGroup.set(value, normalized);
}

const LRT_JAKARTA_STOP_IDS = new Set([
  "lrt:kelapa-gading",
  "lrt:boulevard-utara-summarecon-mall",
  "lrt:boulevard-selatan",
  "lrt:pulomas",
  "lrt:equestrian",
  "lrt:velodrome",
  "lrt:rawamangun",
  "lrt:manggarai",
]);

/*
 * Reviewed seed landmarks, mostly from the 2026-07-18 passenger-place artifact. The
 * artifact contains many OSM points, so this small set is kept in the initial
 * bundle to make the important destination searches useful while offline.
 * Taman Mini uses the reviewed LRT station-area coordinate from the same dated
 * Jakarta rail evidence. These are place candidates, not boarding guarantees.
 */
const OFFLINE_LANDMARKS: ReadonlyArray<OfflineLandmark> = [
  {
    id: "place:landmark:monas",
    name: "Monumen Nasional",
    aliases: ["Monas"],
    lat: -6.1754024,
    lon: 106.8271692,
    detail: "Landmark · Jakarta Pusat",
  },
  {
    id: "place:landmark:grand-indonesia",
    name: "Grand Indonesia Shopping Town",
    aliases: ["Grand Indonesia", "GI"],
    lat: -6.1957601,
    lon: 106.8214547,
    detail: "Landmark · Jakarta Pusat",
  },
  {
    id: "place:landmark:lippo-mall-nusantara",
    name: "Lippo Mall Nusantara",
    aliases: ["Lippo Mal Nusantara", "Plaza Semanggi", "The Plaza Semanggi", "Plangi", "LMN"],
    lat: -6.219754,
    lon: 106.814478,
    detail: "Mall · Jakarta Selatan",
  },
  {
    id: "place:landmark:gbk",
    name: "Stadion Utama Gelora Bung Karno",
    aliases: ["Gelora Bung Karno", "GBK", "Senayan"],
    lat: -6.218612,
    lon: 106.8025541,
    detail: "Landmark · Jakarta Pusat",
  },
  {
    id: "place:landmark:taman-mini",
    name: "Taman Mini Indonesia Indah",
    aliases: ["Taman Mini", "TMII"],
    lat: -6.2929106,
    lon: 106.8805429,
    detail: "Landmark · Jakarta Timur",
  },
  {
    id: "place:landmark:kota-tua",
    name: "Kota Tua",
    aliases: ["Old Town"],
    lat: -6.1368624,
    lon: 106.8150708,
    detail: "Landmark · Jakarta Barat",
  },
  {
    id: "place:landmark:ragunan",
    name: "Kebun Binatang Ragunan",
    aliases: ["Ragunan"],
    lat: -6.3114056,
    lon: 106.8216897,
    detail: "Landmark · Jakarta Selatan",
  },
  {
    id: "place:landmark:ancol",
    name: "Ancol",
    aliases: ["Taman Impian Jaya Ancol"],
    lat: -6.1267961,
    lon: 106.8494416,
    detail: "Landmark · Jakarta Utara",
  },
  {
    id: "place:landmark:jakarta-international-stadium",
    name: "Jakarta International Stadium",
    aliases: ["JIS"],
    lat: -6.126689,
    lon: 106.85587,
    detail: "Landmark · Jakarta Utara",
  },
  {
    ...airportStation,
    aliases: ["CGK", "Soetta", "Bandara Soetta", "Soekarno Hatta", "Airport"],
  },
];

const indexedLandmarks: ReadonlyArray<IndexedLandmark> = OFFLINE_LANDMARKS.map((landmark) => ({
  ...landmark,
  names: [landmark.name, ...landmark.aliases]
    .map(normalizeSearchText)
    .filter((value) => value.length > 0)
    .map(indexName),
}));

const indexedStopsCache = new WeakMap<object, ReadonlyArray<IndexedStop>>();

const abortError = (signal: AbortSignal): Error => {
  if (signal.reason instanceof Error) return signal.reason;
  if (typeof DOMException !== "undefined")
    return new DOMException("Search was aborted", "AbortError");
  return new Error("Search was aborted");
};

const throwIfAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw abortError(signal);
};

const isValidCoordinate = (lat: number, lon: number): boolean =>
  Number.isFinite(lat) &&
  Number.isFinite(lon) &&
  lat >= -90 &&
  lat <= 90 &&
  lon >= -180 &&
  lon <= 180;

const coordinatePattern =
  /^\s*(?:lat\s*[:=]\s*)?(-?\d+(?:\.\d+)?)\s*[,;\s]+\s*(?:lon(?:gitude)?|lng)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*$/i;

const parseCoordinate = (value: string): Coordinate | undefined => {
  const match = coordinatePattern.exec(value);
  if (match === null) return undefined;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return isValidCoordinate(lat, lon) ? { lat, lon } : undefined;
};

const haversineMeters = (left: Coordinate, right: Coordinate): number => {
  const earthRadius = 6_371_000;
  const radians = Math.PI / 180;
  const lat1 = left.lat * radians;
  const lat2 = right.lat * radians;
  const dLat = (right.lat - left.lat) * radians;
  const dLon = (right.lon - left.lon) * radians;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const compactForMatch = (value: string): string => compactSearchText(normalizeSearchText(value));

const namesWithAliases = (names: readonly string[]): ReadonlyArray<string> => {
  const expanded = new Set(names.filter((value) => value.length > 0));
  for (const name of expanded) {
    const group = aliasToGroup.get(name);
    if (group !== undefined) for (const alias of group) expanded.add(alias);
  }
  return [...expanded];
};

const operatorKeyFor = (stop: PlannerStop): string => {
  if (stop.operator?.trim() !== undefined && stop.operator.trim() !== "") {
    const operator = normalizeSearchText(stop.operator);
    if (operator === "kalayang" || operator === "skytrain") return "skytrain";
    if (operator.includes("transjakarta")) return "transjakarta";
    if (operator.includes("mrt")) return "mrt-jakarta";
    if (operator.includes("lrt") && operator.includes("jabodebek")) return "lrt-jabodebek";
    if (operator.includes("lrt") && operator.includes("jakarta")) return "lrt-jakarta";
    if (operator.includes("krl") || operator.includes("commuter")) return "krl-commuter";
    return operator;
  }
  const id = stop.id.toLowerCase();
  if (id.startsWith("airport:")) return "airport";
  const source = `${id} ${stop.mode ?? ""} ${stop.detail ?? ""}`.toLowerCase();
  const mode = stop.mode?.toLowerCase() ?? "";
  if (
    mode.includes("bus") ||
    source.includes("transjakarta") ||
    source.includes("bus") ||
    source.includes("tj:")
  )
    return "transjakarta";
  if (source.includes("skytrain") || source.includes("kalayang")) return "skytrain";
  if (source.includes("mrt")) return "mrt-jakarta";
  if (source.includes("jabodebek")) return "lrt-jabodebek";
  if (id.startsWith("lrt:") && LRT_JAKARTA_STOP_IDS.has(id)) return "lrt-jakarta";
  if (id.startsWith("lrt:")) return "lrt-jabodebek";
  if (source.includes("krl") || source.includes("commuter")) return "krl-commuter";
  return "official-transit";
};

const requestedOperatorKey = (query: string): string | undefined => {
  const normalized = normalizeSearchText(query);
  const tokens = new Set(tokenize(normalized));
  if (tokens.has("terminal") && ["1", "2", "3"].some((terminal) => tokens.has(terminal)))
    return "skytrain";
  if (tokens.has("mrt")) return "mrt-jakarta";
  if (tokens.has("krl") || tokens.has("commuter")) return "krl-commuter";
  if (tokens.has("transjakarta") || tokens.has("halte") || tokens.has("bus")) return "transjakarta";
  if (tokens.has("lrt") && tokens.has("jabodebek")) return "lrt-jabodebek";
  if (tokens.has("lrt") && tokens.has("jakarta")) return "lrt-jakarta";
  return undefined;
};

const searchNamesForStop = (stop: PlannerStop, operatorKey: string): ReadonlyArray<string> => {
  const names = [stop.name, ...(stop.aliases ?? [])].map(normalizeSearchText);
  const labels = new Set<string>();
  const normalizedName = names[0]!;
  const add = (label: string): void => {
    labels.add(`${label} ${normalizedName}`);
  };

  if (operatorKey === "transjakarta") {
    add("halte");
    add("transjakarta");
  } else if (operatorKey === "mrt-jakarta") {
    add("mrt");
    add("stasiun");
  } else if (operatorKey === "lrt-jakarta") {
    add("lrt jakarta");
    add("lrt");
    add("stasiun");
  } else if (operatorKey === "lrt-jabodebek") {
    add("lrt jabodebek");
    add("lrt");
    add("stasiun");
  } else if (operatorKey === "krl-commuter") {
    add("krl");
    add("stasiun");
  } else if (operatorKey === "skytrain") {
    add("skytrain");
    add("kalayang");
  }
  return namesWithAliases([...names, ...labels]);
};

const indexStops = (stops: readonly PlannerStop[]): ReadonlyArray<IndexedStop> => {
  const cached = indexedStopsCache.get(stops);
  if (cached !== undefined) return cached;
  const indexed = stops.flatMap((stop): ReadonlyArray<IndexedStop> => {
    if (
      typeof stop.id !== "string" ||
      stop.id.length === 0 ||
      typeof stop.name !== "string" ||
      stop.name.trim() === "" ||
      !isValidCoordinate(stop.lat, stop.lon)
    )
      return [];
    const operatorKey = operatorKeyFor(stop);
    return [
      {
        ...stop,
        names: searchNamesForStop(stop, operatorKey).map(indexName),
        operatorKey,
      },
    ];
  });
  indexedStopsCache.set(stops, indexed);
  return indexed;
};

const scoreNamesFor = (query: string) => {
  const tokens = tokenize(query);
  const compact = compactSearchText(query);
  const score = ({ text, compact: joined }: IndexedName): number => {
    if (text === query) return 1_000;
    if (text.startsWith(query)) return 860;
    if (
      tokens.length &&
      tokens.every((token) => text.startsWith(token) || text.includes(" " + token))
    )
      return 760;
    return joined.includes(compact) ? 560 : 0;
  };
  return (names: readonly IndexedName[]) => {
    let best = 0;
    for (const name of names) {
      best = Math.max(best, score(name));
      if (best === 1_000) break;
    }
    return best;
  };
};

export const inferredDetail = (stop: PlannerStop): string => {
  if (stop.detail?.trim() !== undefined && stop.detail.trim() !== "") return stop.detail.trim();
  const operator = operatorKeyFor(stop);
  if (operator === "transjakarta") return "TransJakarta";
  if (operator === "mrt-jakarta") return "MRT Jakarta";
  if (operator === "lrt-jabodebek") return "LRT Jabodebek";
  if (operator === "lrt-jakarta") return "LRT Jakarta";
  if (operator === "krl-commuter") return "KRL Commuter Line";
  if (operator === "airport") return "Commuter Line Basoetta";
  if (operator === "skytrain") return "Kalayang Skytrain";
  return "Official Jakarta transit";
};

const localStopResults = (
  query: string,
  stops: ReadonlyArray<IndexedStop>,
  nearby: Coordinate | undefined,
): ReadonlyArray<RankedPlace> => {
  const scoreStop = scoreNamesFor(query);
  const requestedOperator = requestedOperatorKey(query);
  return stops.flatMap((stop): ReadonlyArray<RankedPlace> => {
    // A single letter in "LRT" or "halte" would match whole networks.
    if (query.length === 1 && !stop.names[0]?.text.startsWith(query)) return [];
    const distanceMeters = nearby === undefined ? undefined : haversineMeters(nearby, stop);
    const textScore =
      nearby === undefined
        ? stop.names[0]?.text === query
          ? 1_040
          : scoreStop(stop.names)
        : distanceMeters !== undefined && distanceMeters <= 5_000
          ? Math.max(1, 500 - distanceMeters / 20)
          : 0;
    const score =
      textScore <= 0 || nearby !== undefined || requestedOperator === undefined
        ? textScore
        : Math.max(0, textScore + (requestedOperator === stop.operatorKey ? 180 : -180));
    if (score <= 0) return [];
    return [
      {
        place: {
          id: stop.id,
          name: stop.name,
          lat: stop.lat,
          lon: stop.lon,
          detail: inferredDetail(stop),
        },
        score,
        source: "stop",
        operator: stop.operatorKey,
        ...(distanceMeters === undefined ? {} : { distanceMeters }),
      },
    ];
  });
};

const localLandmarkResults = (
  query: string,
  nearby: Coordinate | undefined,
): ReadonlyArray<RankedPlace> => {
  const normalizedQuery = normalizeSearchText(query);
  const scoreLandmark = scoreNamesFor(normalizedQuery);
  return indexedLandmarks.flatMap((landmark): ReadonlyArray<RankedPlace> => {
    if (normalizedQuery.length === 1 && !landmark.names[0]?.text.startsWith(normalizedQuery))
      return [];
    const distanceMeters = nearby === undefined ? undefined : haversineMeters(nearby, landmark);
    const textScore = scoreLandmark(landmark.names);
    const matchScore =
      nearby === undefined
        ? textScore > 0
          ? textScore + 20
          : 0
        : distanceMeters !== undefined && distanceMeters <= 5_000
          ? Math.max(1, 500 - distanceMeters / 20)
          : 0;
    if (matchScore <= 0) return [];
    return [
      {
        place: {
          id: landmark.id,
          name: landmark.name,
          lat: landmark.lat,
          lon: landmark.lon,
          detail: landmark.detail,
        },
        score: matchScore,
        source: "landmark",
        ...(distanceMeters === undefined ? {} : { distanceMeters }),
      },
    ];
  });
};

const names = new Intl.Collator("id-ID");
const sortRanked = (left: RankedPlace, right: RankedPlace): number =>
  right.score - left.score ||
  (left.distanceMeters ?? Number.POSITIVE_INFINITY) -
    (right.distanceMeters ?? Number.POSITIVE_INFINITY) ||
  names.compare(left.place.name, right.place.name);

const dedupeLocalResults = (candidates: ReadonlyArray<RankedPlace>): ReadonlyArray<RankedPlace> => {
  const sorted = [...candidates].sort(sortRanked);
  const retained: RankedPlace[] = [];
  for (const candidate of sorted) {
    if (retained.length >= RESULT_LIMIT) break;
    const name = normalizeSearchText(candidate.place.name);
    const duplicate = retained.some((existing) => {
      if (existing.place.id === candidate.place.id) return true;
      if (normalizeSearchText(existing.place.name) !== name) return false;
      const distance = haversineMeters(existing.place, candidate.place);
      if (candidate.source === "stop" && existing.source === "stop") {
        return candidate.operator === existing.operator && distance <= STOP_DEDUPE_RADIUS_METERS;
      }
      return candidate.source === existing.source && distance <= STOP_DEDUPE_RADIUS_METERS;
    });
    if (!duplicate) retained.push(candidate);
  }
  return retained;
};

const localResults = (
  query: string,
  stops: readonly PlannerStop[],
  nearby: Coordinate | undefined,
): ReadonlyArray<RankedPlace> => {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery === "" && nearby === undefined) return [];
  return dedupeLocalResults([
    ...localStopResults(normalizedQuery, indexStops(stops), nearby),
    ...localLandmarkResults(normalizedQuery, nearby),
  ]);
};

export const localPlace = (query: string, stops: readonly PlannerStop[]) =>
  localResults(query, stops, undefined)[0]?.place;

const geocoderUrl = (query: string, coordinate: Coordinate | undefined): string => {
  const params = new URLSearchParams({ q: query, limit: String(GEOCODER_LIMIT) });
  if (coordinate !== undefined) {
    params.set("lat", coordinate.lat.toFixed(5));
    params.set("lng", coordinate.lon.toFixed(5));
  }
  return `/api/geocode?${params.toString()}`;
};

const fetchGeocoderPayload = async (
  fetcher: typeof globalThis.fetch,
  query: string,
  coordinate: Coordinate | undefined,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<unknown | undefined> => {
  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort(signal.reason);
  signal.addEventListener("abort", forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(geocoderUrl(query, coordinate), {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) return undefined;
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", forwardAbort);
  }
};

class GeocoderError extends Schema.TaggedErrorClass<GeocoderError>()(
  "PlannerPlaces.GeocoderError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {}

// The district alone is ambiguous (e.g. Makasar in East Jakarta).
// Some OSM city fields contain a whole comma-separated address.
const mapContext = ({ district, city, state }: GeocodeHit) => {
  const area = district?.trim();
  const municipality = city?.split(",").at(-1)?.trim();
  const region =
    area === "Makasar" && municipality?.includes("Jakarta") ? "Jakarta Timur" : municipality;
  return [...new Set([area, region].filter(Boolean))].join(", ") || state?.trim() || "Jabodetabek";
};

const requestGeocoder = Effect.fn("PlannerPlaces.requestGeocoder")(function* (
  fetcher: typeof globalThis.fetch,
  query: string,
  coordinate: Coordinate | undefined,
  signal: AbortSignal,
  timeoutMs: number,
) {
  const payload = yield* Effect.tryPromise({
    try: () => fetchGeocoderPayload(fetcher, query, coordinate, signal, timeoutMs),
    catch: (cause) => new GeocoderError({ operation: "request geocoder matches", cause }),
  });
  if (payload === undefined) return [] as ReadonlyArray<RankedPlace>;
  const decoded = yield* Schema.decodeUnknownEffect(GeocodeResponse)(payload);
  const scoreHit = scoreNamesFor(normalizeSearchText(query));
  return decoded.hits.flatMap((hit): ReadonlyArray<RankedPlace> => {
    const label = hit.housenumber === undefined ? hit.name : `${hit.name} ${hit.housenumber}`;
    const normalizedName = normalizeSearchText(hit.name);
    const nameScore = scoreHit([indexName(normalizedName)]);
    // A fuzzy backend result must still share a meaningful token with the
    // query. This prevents "Manhattan" from surfacing Soekarno-Hatta merely
    // because the backend saw the substring "hattan".
    if (nameScore <= 0) return [];
    const apiScore =
      hit.score <= 1
        ? 400 + Math.max(0, Math.min(100, hit.score * 100))
        : 500 + Math.max(0, Math.min(400, (hit.score - 2) * 100));
    const nameRelevance = nameScore >= 1_000 ? 900 : nameScore + 40;
    return [
      {
        place: {
          id: `geocode:${hit.lat.toFixed(5)}:${hit.lng.toFixed(5)}:${compactForMatch(hit.name).slice(0, 40)}`,
          name: label,
          lat: hit.lat,
          lon: hit.lng,
          detail: `Peta · ${mapContext(hit)}`,
        },
        source: "geocoder",
        // The geocoder score is normally 2–6. An exact returned name should
        // beat a weak local prefix, while local exact stop names remain useful.
        score: Math.max(apiScore, nameRelevance),
      },
    ];
  });
});

const mergeResults = (
  local: ReadonlyArray<RankedPlace>,
  remote: ReadonlyArray<RankedPlace>,
): ReadonlyArray<PlannerPlace> => {
  const merged: RankedPlace[] = [...local];
  for (const candidate of remote) {
    // A prefix like "lebak" can match both an official stop and a
    // neighbourhood over a kilometre away. Keep both recognizable choices,
    // with the stop first. Nearby duplicates need just one entry.
    const name = normalizeSearchText(candidate.place.name);
    const sameName = (match: RankedPlace) => normalizeSearchText(match.place.name) === name;
    const index = merged.findIndex((match) => match.source === "stop" && sameName(match));
    const stop = merged[index];
    if (stop && stop.score <= candidate.score) {
      merged[index] = { ...stop, score: candidate.score + 1 };
    }
    const duplicate = merged.some(
      (match) =>
        sameName(match) &&
        haversineMeters(match.place, candidate.place) <= STOP_DEDUPE_RADIUS_METERS,
    );
    if (!duplicate) merged.push(candidate);
  }
  return merged
    .sort(sortRanked)
    .slice(0, RESULT_LIMIT)
    .map(({ place }) => place);
};

/**
 * Search official transit stops and the compact offline landmark set, then
 * enrich with the local geocoder when it responds. Local matches survive
 * geocoder errors, malformed responses, and timeouts. A caller cancellation is
 * propagated so stale typeahead requests cannot update the endpoint.
 */
export const searchPlaces = async (
  query: string,
  stops: readonly PlannerStop[],
  signal: AbortSignal,
  options: PlannerSearchOptions = {},
): Promise<ReadonlyArray<PlannerPlace>> => {
  throwIfAborted(signal);
  const text = query.trim();
  if (!text) return [];

  const coordinate = parseCoordinate(text);
  const baseline =
    coordinate === undefined
      ? localResults(text, stops, undefined)
      : [
          {
            place: {
              id: `coordinate:${coordinate.lat.toFixed(5)}:${coordinate.lon.toFixed(5)}`,
              name: `${coordinate.lat.toFixed(5)}, ${coordinate.lon.toFixed(5)}`,
              lat: coordinate.lat,
              lon: coordinate.lon,
              detail: "Koordinat yang dimasukkan",
            },
            score: 2_000,
            source: "coordinate" as const,
          },
          ...localResults(text, stops, coordinate),
        ];

  // A matching map result should not disappear and reappear with every
  // letter. Recheck its name against this query, then use the same ranking
  // as a fresh prefix hit. Only the new response decides the final list.
  if (options.onLocal) {
    const prefix = normalizeSearchText(text);
    const retained: RankedPlace[] = [];
    if (coordinate === undefined && prefix.length >= 2) {
      for (const place of options.previous ?? []) {
        if (place.id.startsWith("geocode:") && normalizeSearchText(place.name).startsWith(prefix))
          retained.push({ source: "geocoder", place, score: 900 });
      }
    }
    options.onLocal(mergeResults(baseline, retained));
  }

  const fetcher = options.fetcher ?? globalThis.fetch;
  let remote: ReadonlyArray<RankedPlace> = [];
  if (text.length >= 2 && coordinate === undefined && typeof fetcher === "function") {
    try {
      remote = await Effect.runPromise(
        Effect.gen(function* () {
          const delay = options.remoteDelayMs ?? 0;
          if (delay > 0) yield* Effect.sleep(`${delay} millis`);
          return yield* requestGeocoder(
            fetcher,
            text,
            coordinate,
            signal,
            options.geocoderTimeoutMs ?? DEFAULT_GEOCODER_TIMEOUT_MS,
          );
        }),
        { signal },
      );
    } catch {
      if (signal.aborted) throw abortError(signal);
      // The geocoder is an enhancement. A network, decode, or schema failure
      // leaves the local planner usable.
    }
  }
  throwIfAborted(signal);
  return mergeResults(baseline, remote);
};

export const parsePlannerCoordinate = parseCoordinate;
