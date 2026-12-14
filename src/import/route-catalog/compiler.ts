import { createHash } from "node:crypto";
import { Effect, Schema } from "effect";
import { Catalog, Enrichments, type RouteEntry, type Evidence } from "./schema.js";
import { CatalogError, catalogError } from "./errors.js";
import { readFeed } from "./raw.js";
import {
  classifyStops,
  corridorIdentity,
  dayPattern,
  days,
  distanceKm,
  namespace,
  passengerClass,
  seconds,
  summarizeInfrastructure,
  unique,
} from "./rules.js";

const Network = Schema.Struct({
  schemaVersion: Schema.Literal("2"),
  generatedAt: Schema.String,
  routes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      shortName: Schema.optionalKey(Schema.String),
      longName: Schema.optionalKey(Schema.String),
      color: Schema.optionalKey(Schema.String),
    }),
  ),
  patterns: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      routeId: Schema.String,
      stopIds: Schema.Array(Schema.String),
    }),
  ),
  trips: Schema.Array(
    Schema.Struct({ id: Schema.String, patternId: Schema.String, serviceId: Schema.String }),
  ),
  stops: Schema.Array(Schema.Struct({ id: Schema.String })),
});
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const group = <A>(items: ReadonlyArray<A>, key: (item: A) => string) => {
  const result = new Map<string, Array<A>>();
  for (const item of items) {
    const id = key(item);
    const values = result.get(id) ?? [];
    values.push(item);
    result.set(id, values);
  }
  return result;
};
const evidence = (
  sources: string[],
  rule: string,
  confidence: Evidence["confidence"] = "high",
): Evidence => ({ sources, rule, confidence, url: null, retrievedOn: null });
export const derivations: Record<string, Evidence> = {
  identity: evidence(
    ["routes.txt:route_id,route_short_name,route_long_name,route_color", "network.json:routes"],
    "Exact compiled route join; family is leading numeric code (L13E special case), a naming group, not an operational guarantee. Unknown suffix meaning is null.",
    "medium",
  ),
  service: evidence(
    ["routes.txt:route_desc,route_short_name", "official-services"],
    "BRT numeric-only names = trunk; other BRT = branch; other classes map one-to-one to the documented taxonomy.",
  ),
  fare: evidence(
    [
      "fare_rules.txt:fare_id,route_id,origin_id,destination_id,contains_id",
      "fare_attributes.txt:fare_id,price,currency_type,payment_method,transfers,transfer_duration",
      "gtfs-reference",
    ],
    "Join fare rules to products; amount/currency only when all products agree; absent fare is null, not zero. Premium means any price >3500 IDR. Blank transfers = unlimited per GTFS, within recorded duration; not proof of cross-mode integration.",
  ),
  operating: evidence(
    [
      "agency.txt:agency_timezone",
      "trips.txt:trip_id,service_id",
      "calendar.txt:*",
      "calendar_dates.txt:*",
      "frequencies.txt:*",
    ],
    "Retain every trip/service window and calendar exception. Weekday masks are nominal, not today's eligibility. Expiry uses assessedOn. Typical headway is duration-weighted median of frequency rows, not combined route headway. Route window uses union; short <=2h. Limited hours means union <17h or gaps within its envelope.",
    "medium",
  ),
  infrastructure: evidence(
    [
      "network.json:patterns.stopIds",
      "stops.txt:stop_id,location_type,parent_station,platform_code",
      "stop-halte",
      "stop-platform",
      "stop-roadside",
      "stop-unknown",
    ],
    "Unique compiled pattern stop IDs, not parent-collapsed station counts. Shares include unknown in denominator. Any unknown => indeterminate. Enclosed BRT is a feed-based proxy, not a site inspection.",
    "medium",
  ),
  topology: evidence(
    [
      "network.json:patterns",
      "trips.txt:trip_headsign,shape_id",
      "routes.txt:route_long_name",
      "shapes.txt:shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon",
      "stops.txt:parent_station,stop_name",
    ],
    "Compiled pattern count. Closed if endpoints equal or share an explicit parent. Loop includes out-and-back. Advertised termini split route_long_name on spaced hyphen, without guessing intermediate turnarounds. Shape length is haversine sum, rounded to 0.01 km, full pattern not half-loop.",
    "medium",
  ),
  quality: evidence(
    [
      "calendar.txt:*",
      "calendar_dates.txt:*",
      "frequencies.txt:*",
      "route_list.txt:*",
      "trips.txt:*",
      "fare_rules.txt:*",
      "stops.txt:*",
      "network.json:patterns,trips",
    ],
    "Flags expose missing data, stale calendars, limited patterns, short windows, both-end headsigns, route_list disagreements, unknown infrastructure, scheduled-only trips and current-service uncertainty. No live service verification.",
  ),
  "stop-fields": evidence(
    ["stops.txt:stop_id,stop_name,location_type,parent_station,platform_code,stop_lat,stop_lon"],
    "Direct GTFS stop fields; id is gtfs:transjakarta:stop:<stop_id>.",
  ),
  "stop-halte": evidence(
    ["stops.txt:stop_id,location_type,parent_station,platform_code"],
    "H-prefixed station (type 1) with at least one G child having a platform code => inferred BRT halte. H prefix alone is insufficient.",
    "medium",
  ),
  "stop-platform": evidence(
    ["stops.txt:stop_id,location_type,parent_station,platform_code"],
    "G-prefixed type-0 child of an inferred BRT halte => platform, including a missing code if siblings establish the parent's structure.",
    "medium",
  ),
  "stop-roadside": evidence(
    ["stops.txt:stop_id,location_type,parent_station,platform_code"],
    "B-prefixed type-0 stop with neither parent nor platform code => inferred roadside/non-enclosed stop. Includes terminal bays; physical shelter and lane segregation not guaranteed.",
    "medium",
  ),
  "stop-unknown": evidence(
    ["stops.txt:stop_id,location_type,parent_station,platform_code"],
    "Unverified structures, including B station parents, P bays, TEMP records and H stations without coded G children, remain unknown.",
    "low",
  ),
};

export const compileCatalog = Effect.fn("RouteCatalog.compile")(function* (input: {
  archive: Uint8Array;
  networkJson: string;
  enrichmentsJson: string;
  networkArtifact: string;
}) {
  const parseJson = Effect.fn("RouteCatalog.parseJson")(function* (value: string, context: string) {
    return yield* Effect.try({
      try: (): unknown => JSON.parse(value),
      catch: catalogError("parseJson", context),
    });
  });
  const network = yield* Schema.decodeUnknownEffect(Network)(
    yield* parseJson(input.networkJson, "network"),
  ).pipe(Effect.mapError(catalogError("decode", "network")));
  const enrichments = yield* Schema.decodeUnknownEffect(Enrichments)(
    yield* parseJson(input.enrichmentsJson, "enrichments"),
  ).pipe(Effect.mapError(catalogError("decode", "enrichments")));
  const feed = yield* readFeed(input.archive);
  const fail = (context: string, reason: string) =>
    new CatalogError({ operation: "compile", context, reason });
  for (const [name, ids] of [
    ["routes", feed.routes.map((r) => r.route_id)],
    ["stops", feed.stops.map((s) => s.stop_id)],
    ["trips", feed.trips.map((t) => t.trip_id)],
    ["calendars", feed.calendars.map((c) => c.service_id)],
    ["fares", feed.fares.map((f) => f.fare_id)],
    ["network routes", network.routes.map((r) => r.id)],
  ] as const)
    if (new Set(ids).size !== ids.length) return yield* fail(name, "Duplicate identifiers");
  const timezone = feed.agencies[0]?.agency_timezone;
  if (!timezone || feed.agencies.some((a) => a.agency_timezone !== timezone))
    return yield* fail("agency.txt", "Expected a single shared timezone");
  const rawRoutes = new Map(feed.routes.map((r) => [namespace("route", r.route_id), r]));
  const rawTrips = new Map(feed.trips.map((t) => [namespace("trip", t.trip_id), t]));
  const rawStops = new Map(feed.stops.map((s) => [namespace("stop", s.stop_id), s]));
  const patterns = new Map(network.patterns.map((p) => [p.id, p]));
  const stopTimes = group(feed.stopTimes, (s) => s.trip_id);
  if (rawRoutes.size !== network.routes.length)
    return yield* fail("network routes", "GTFS and compiled route coverage differ");
  if (rawTrips.size !== network.trips.length || rawStops.size !== network.stops.length)
    return yield* fail("network", "GTFS and compiled trip/stop coverage differ");
  for (const stop of network.stops)
    if (!rawStops.has(stop.id)) return yield* fail(stop.id, "Compiled stop missing from GTFS");
  for (const trip of network.trips) {
    const raw = rawTrips.get(trip.id);
    const pattern = patterns.get(trip.patternId);
    if (
      !raw ||
      !pattern ||
      pattern.routeId !== namespace("route", raw.route_id) ||
      trip.serviceId !== namespace("service", raw.service_id)
    )
      return yield* fail(trip.id, "Compiled trip route/service mismatch");
    const sequence = [...(stopTimes.get(raw.trip_id) ?? [])]
      .sort((a, b) => a.stop_sequence - b.stop_sequence)
      .map((s) => namespace("stop", s.stop_id));
    if (JSON.stringify(sequence) !== JSON.stringify(pattern.stopIds))
      return yield* fail(trip.id, "Compiled and GTFS stop sequences differ");
  }
  const calendarIds = new Set([
    ...feed.calendars.map((c) => c.service_id),
    ...feed.calendarDates.map((c) => c.service_id),
  ]);
  for (const trip of feed.trips)
    if (!calendarIds.has(trip.service_id) || !rawRoutes.has(namespace("route", trip.route_id)))
      return yield* fail(trip.trip_id, "Orphan route/calendar");
  for (const stop of feed.stops)
    if (stop.parent_station && !rawStops.has(namespace("stop", stop.parent_station)))
      return yield* fail(stop.stop_id, "Orphan parent station");
  for (const frequency of feed.frequencies)
    if (
      !rawTrips.has(namespace("trip", frequency.trip_id)) ||
      seconds(frequency.end_time) <= seconds(frequency.start_time)
    )
      return yield* fail(frequency.trip_id, "Invalid frequency interval or orphan trip");
  for (const rule of feed.fareRules)
    if (
      !feed.fares.some((f) => f.fare_id === rule.fare_id) ||
      (rule.route_id && !rawRoutes.has(namespace("route", rule.route_id)))
    )
      return yield* fail(rule.fare_id, "Orphan fare rule");
  const stops = yield* classifyStops(feed.stops, enrichments);
  const frequenciesByTrip = group(feed.frequencies, (f) => f.trip_id);
  const tripsByRoute = group(feed.trips, (t) => t.route_id);
  const patternsByRoute = group(network.patterns, (p) => p.routeId);
  const shapeGroups = group(feed.shapes, (s) => s.shape_id);
  const shapeLengths = new Map<string, number>();
  for (const [id, points] of shapeGroups) {
    points.sort((a, b) => a.shape_pt_sequence - b.shape_pt_sequence);
    let km = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (a && b)
        km += distanceKm(
          { latitude: a.shape_pt_lat, longitude: a.shape_pt_lon },
          { latitude: b.shape_pt_lat, longitude: b.shape_pt_lon },
        );
    }
    if (points.length > 1) shapeLengths.set(id, Math.round(km * 100) / 100);
  }
  const unknownRouteList = unique(
    feed.routeList.filter((r) => !rawTrips.has(namespace("trip", r.trip_id))).map((r) => r.trip_id),
  );
  const mismatchedRouteList = unique(
    feed.routeList
      .filter((r) => {
        const fs = frequenciesByTrip.get(r.trip_id) ?? [];
        return (
          fs.length === 0 ||
          Math.min(...fs.map((f) => seconds(f.start_time))) !== seconds(r.start_time) ||
          Math.max(...fs.map((f) => seconds(f.end_time))) !== seconds(r.end_time)
        );
      })
      .map((r) => r.trip_id),
  );
  const routes: Record<string, RouteEntry> = {};
  for (const compiled of [...network.routes].sort((a, b) => a.id.localeCompare(b.id, "en"))) {
    const raw = rawRoutes.get(compiled.id);
    if (!raw) return yield* fail(compiled.id, "Missing raw route");
    if (
      (raw.route_short_name ?? "") !== (compiled.shortName ?? "") ||
      (raw.route_long_name ?? "") !== (compiled.longName ?? "") ||
      (raw.route_color ?? null) !== (compiled.color ?? null)
    )
      return yield* fail(compiled.id, "Compiled identity differs from GTFS");
    const shortName = raw.route_short_name ?? raw.route_id;
    const trips = tripsByRoute.get(raw.route_id) ?? [];
    const routePatterns = patternsByRoute.get(compiled.id) ?? [];
    const serviceIds = unique(trips.map((t) => t.service_id));
    const calendars = serviceIds.map((id) => {
      const c = feed.calendars.find((row) => row.service_id === id);
      const exceptions = feed.calendarDates
        .filter((row) => row.service_id === id)
        .map((row) => ({
          date: row.date,
          type: row.exception_type === 1 ? (1 as const) : (2 as const),
        }))
        .sort((a, b) => a.date.localeCompare(b.date, "en"));
      const endDate = c?.end_date ?? null;
      const asOf = enrichments.assessedOn.replaceAll("-", "");
      return {
        serviceId: id,
        days: c ? days.filter((day) => c[day] === 1) : [],
        startDate: c?.start_date ?? null,
        endDate,
        expired:
          endDate === null
            ? !exceptions.some((e) => e.type === 1 && e.date >= asOf)
            : endDate < asOf,
        exceptions,
      };
    });
    const nominalDays = days.filter((day) => calendars.some((c) => c.days.includes(day)));
    const unexpiredDays = days.filter((day) =>
      calendars.some((c) => !c.expired && c.days.includes(day)),
    );
    const windows = trips
      .flatMap((t) =>
        (frequenciesByTrip.get(t.trip_id) ?? []).map((f) => ({
          tripId: t.trip_id,
          serviceId: t.service_id,
          startSeconds: seconds(f.start_time),
          endSeconds: seconds(f.end_time),
          headwaySeconds: f.headway_secs,
          exactTimes: f.exact_times === 1 ? (1 as const) : (0 as const),
        })),
      )
      .sort((a, b) => a.tripId.localeCompare(b.tripId, "en") || a.startSeconds - b.startSeconds);
    const merged: Array<{ start: number; end: number }> = [];
    for (const w of [...windows].sort((a, b) => a.startSeconds - b.startSeconds)) {
      const last = merged.at(-1);
      if (last && last.end >= w.startSeconds) last.end = Math.max(last.end, w.endSeconds);
      else merged.push({ start: w.startSeconds, end: w.endSeconds });
    }
    const duration = merged.reduce((sum, w) => sum + w.end - w.start, 0);
    const totalWeight = windows.reduce((sum, w) => sum + w.endSeconds - w.startSeconds, 0);
    let weight = 0,
      typical: number | null = null;
    for (const w of [...windows].sort((a, b) => a.headwaySeconds - b.headwaySeconds)) {
      weight += w.endSeconds - w.startSeconds;
      if (weight >= totalWeight / 2) {
        typical = w.headwaySeconds;
        break;
      }
    }
    const hasShortTripWindow = trips.some((t) => {
      const ws = windows.filter((w) => w.tripId === t.trip_id);
      return (
        ws.length > 0 &&
        Math.max(...ws.map((w) => w.endSeconds)) - Math.min(...ws.map((w) => w.startSeconds)) <=
          7200
      );
    });
    const products: RouteEntry["fare"]["products"][number][] = [];
    for (const rule of feed.fareRules.filter((r) => !r.route_id || r.route_id === raw.route_id)) {
      const fare = feed.fares.find((f) => f.fare_id === rule.fare_id);
      if (!fare) return yield* fail(rule.fare_id, "Unknown fare");
      products.push({
        fareId: fare.fare_id,
        amount: fare.price,
        currency: fare.currency_type,
        paymentMethod: fare.payment_method === 1 ? 1 : 0,
        transfers: fare.transfers ?? null,
        transferMeaning:
          fare.transfers === undefined
            ? "unlimited-within-duration"
            : `${fare.transfers}-transfers`,
        transferDurationSeconds: fare.transfer_duration ?? null,
        originId: rule.origin_id ?? null,
        destinationId: rule.destination_id ?? null,
        containsId: rule.contains_id ?? null,
      });
    }
    const amounts = new Set(products.map((p) => p.amount)),
      currencies = new Set(products.map((p) => p.currency));
    const infrastructure = yield* summarizeInfrastructure(
      routePatterns.flatMap((p) => p.stopIds),
      stops,
    );
    const termini = routePatterns
      .map((p) => {
        const first = p.stopIds[0] ?? "",
          last = p.stopIds.at(-1) ?? "";
        const a = stops[first],
          b = stops[last];
        return {
          patternId: p.id,
          firstStopId: first,
          lastStopId: last,
          firstName: a?.name ?? "",
          lastName: b?.name ?? "",
          closed:
            first === last || Boolean(a && b && (a.parentId ?? a.id) === (b.parentId ?? b.id)),
        };
      })
      .sort((a, b) => a.patternId.localeCompare(b.patternId, "en"));
    const closedPatternCount = termini.filter((t) => t.closed).length;
    const shapes = unique(trips.flatMap((t) => (t.shape_id ? [t.shape_id] : []))).flatMap((id) => {
      const lengthKm = shapeLengths.get(id);
      return lengthKm === undefined ? [] : [{ shapeId: id, lengthKm }];
    });
    const scheduledOnlyTripIds = unique(
      trips.filter((t) => !frequenciesByTrip.has(t.trip_id)).map((t) => t.trip_id),
    );
    const flags = ["current-service-not-verified"];
    if (calendars.some((c) => c.expired)) flags.push("expired-calendar");
    if (calendars.some((c) => c.days.length < 7)) flags.push("limited-day-pattern");
    if (windows.length && (duration < 17 * 3600 || merged.length > 1)) flags.push("limited-hours");
    if (hasShortTripWindow) flags.push("short-trip-window");
    if (
      trips.some((t) => {
        const ws = windows.filter((w) => w.tripId === t.trip_id);
        return (
          ws.length > 0 &&
          Math.max(...ws.map((w) => w.endSeconds)) - Math.min(...ws.map((w) => w.startSeconds)) <
            17 * 3600
        );
      })
    )
      flags.push("limited-pattern-hours");
    if (scheduledOnlyTripIds.length) flags.push("trips-without-frequencies");
    if (trips.some((t) => !t.shape_id || !shapeLengths.has(t.shape_id)))
      flags.push("missing-shape");
    if (trips.some((t) => /\bdan\b/i.test(t.trip_headsign ?? "")))
      flags.push("headsign-names-both-ends");
    if (trips.some((t) => mismatchedRouteList.includes(t.trip_id)))
      flags.push("route-list-window-mismatch");
    if (!products.length) flags.push("missing-fare-rule");
    if (infrastructure.unknown) flags.push("unknown-stop-infrastructure");
    if (closedPatternCount) flags.push("closed-pattern-not-directional-termini");
    if (products.some((p) => p.amount > 3500)) flags.push("premium-fare");
    if (raw.route_desc === "Bus Wisata") flags.push("tourist-service");
    routes[compiled.id] = {
      id: compiled.id,
      identity: {
        rawId: raw.route_id,
        shortName,
        longName: raw.route_long_name ?? "",
        color: raw.route_color ?? null,
        ...corridorIdentity(shortName),
        variantMeaning: enrichments.variants[raw.route_id]?.meaning ?? null,
      },
      service: {
        rawClass: raw.route_desc,
        passengerClass: yield* passengerClass(raw.route_desc, shortName),
      },
      fare: {
        status: products.length ? "known" : "missing",
        amount: amounts.size === 1 ? (products[0]?.amount ?? null) : null,
        currency: currencies.size === 1 ? (products[0]?.currency ?? null) : null,
        free: products.length ? products.every((p) => p.amount === 0) : null,
        premium: products.length ? products.some((p) => p.amount > 3500) : null,
        products,
      },
      operating: {
        timezone,
        calendars,
        nominalDays,
        unexpiredDays,
        dayPattern: dayPattern(nominalDays),
        windows,
        firstStartSeconds: merged[0]?.start ?? null,
        lastEndSeconds: merged.at(-1)?.end ?? null,
        minHeadwaySeconds: windows.length
          ? Math.min(...windows.map((w) => w.headwaySeconds))
          : null,
        typicalHeadwaySeconds: typical,
        veryShortServiceWindow: windows.length > 0 && duration <= 7200,
        hasShortTripWindow,
        limitedHours: windows.length > 0 && (duration < 17 * 3600 || merged.length > 1),
        scheduledOnlyTripIds,
      },
      infrastructure,
      topology: {
        patternCount: routePatterns.length,
        closedPatternCount,
        form: !routePatterns.length
          ? "unknown"
          : !closedPatternCount
            ? "linear"
            : closedPatternCount === routePatterns.length
              ? "loop"
              : "mixed",
        termini,
        headsigns: unique(trips.flatMap((t) => (t.trip_headsign ? [t.trip_headsign] : []))),
        advertisedTermini: (raw.route_long_name ?? "").split(" - "),
        shapes,
        minLengthKm: shapes.length ? Math.min(...shapes.map((s) => s.lengthKm)) : null,
        maxLengthKm: shapes.length ? Math.max(...shapes.map((s) => s.lengthKm)) : null,
      },
      qualityFlags: flags.sort(),
      provenance: {
        identity: ["identity", ...(enrichments.variants[raw.route_id]?.evidence ?? [])],
        service: ["service"],
        fare: ["fare"],
        operating: ["operating"],
        infrastructure: ["infrastructure"],
        topology: ["topology"],
        qualityFlags: ["quality"],
      },
    };
  }
  const stopStructureCounts: Record<string, number> = {};
  for (const s of feed.stops) {
    const key = `${s.stop_id[0]}|type=${s.location_type ?? 0}|parent=${Boolean(s.parent_station)}|platformCode=${Boolean(s.platform_code)}`;
    stopStructureCounts[key] = (stopStructureCounts[key] ?? 0) + 1;
  }
  return yield* Schema.decodeUnknownEffect(Catalog)({
    schemaVersion: "1",
    catalogVersion: enrichments.catalogVersion,
    assessedOn: enrichments.assessedOn,
    network: {
      artifact: input.networkArtifact,
      schemaVersion: network.schemaVersion,
      generatedAt: network.generatedAt,
      sha256: digest(input.networkJson),
    },
    source: {
      archive: "transjakarta.zip",
      sha256: digest(input.archive),
      enrichmentsSha256: digest(input.enrichmentsJson),
    },
    evidence: { ...derivations, ...enrichments.evidence },
    audit: {
      rawRouteCount: feed.routes.length,
      compiledRouteCount: network.routes.length,
      rawStopCount: feed.stops.length,
      routeListRows: feed.routeList.length,
      routeListUnknownTripIds: unknownRouteList,
      routeListWindowMismatchTripIds: mismatchedRouteList,
      stopStructureCounts,
      unusedCalendarIds: unique(
        feed.calendars
          .filter((c) => !feed.trips.some((t) => t.service_id === c.service_id))
          .map((c) => c.service_id),
      ),
      calendarDateRows: feed.calendarDates.length,
      expiredCalendarIds: unique(
        feed.calendars
          .filter((c) => c.end_date < enrichments.assessedOn.replaceAll("-", ""))
          .map((c) => c.service_id),
      ),
      fareProducts: feed.fares
        .map((f) => ({
          fareId: f.fare_id,
          amount: f.price,
          currency: f.currency_type,
          assignedRouteCount: Object.values(routes).filter((r) =>
            r.fare.products.some((p) => p.fareId === f.fare_id),
          ).length,
        }))
        .sort((a, b) => a.fareId.localeCompare(b.fareId, "en")),
    },
    routes,
    stops,
  }).pipe(Effect.mapError(catalogError("validateOutput", "catalog")));
});
