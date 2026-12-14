import { Effect } from "effect";
import type { RawStop } from "../gtfs/raw.js";
import { CatalogError } from "./errors.js";
import type { Enrichments, PassengerClass, StopClassification } from "./schema.js";
import type { Schema } from "effect";

export const namespace = (kind: string, id: string) => `gtfs:transjakarta:${kind}:${id}`;
export const seconds = (time: string) =>
  time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
export const unique = (values: ReadonlyArray<string>) => [...new Set(values)].sort();
export const days = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export const dayPattern = (values: ReadonlyArray<string>) =>
  values.length === 7 ? "daily" : values.join(",") || "no-weekly-service";

export const passengerClass = Effect.fn("RouteCatalog.passengerClass")(function* (
  raw: string,
  shortName: string,
) {
  const classes: Record<string, Schema.Schema.Type<typeof PassengerClass>> = {
    BRT: /^\d+$/.test(shortName) ? "brt-trunk" : "brt-branch",
    "Angkutan Umum Integrasi": "urban-feeder",
    Mikrotrans: "feeder-minibus",
    Transjabodetabek: "commuter-regional",
    Royaltrans: "premium",
    "Bus Wisata": "tourist",
    Shuttle: "shuttle",
    Rusun: "residential",
  };
  const result = classes[raw];
  if (!result)
    return yield* new CatalogError({
      operation: "classify",
      context: shortName,
      reason: `Unknown route_desc: ${raw}`,
    });
  return result;
});

// Only numeric-leading route names form corridor families. L13E is an explicitly
// observed express naming exception; JAK/B/D/S/T codes are not corridor numbers.
export const corridorIdentity = (shortName: string) => {
  const match = /^(?:L(?=13E$))?(\d+)([A-Z]*)$/.exec(shortName);
  return {
    corridorFamily: match?.[1] ?? null,
    variantToken: match ? shortName.replace(match[1] ?? "", "") || null : null,
  };
};

export const classifyStops = Effect.fn("RouteCatalog.classifyStops")(function* (
  stops: ReadonlyArray<RawStop>,
  enrichments: Enrichments,
) {
  const byId = new Map(stops.map((stop) => [stop.stop_id, stop]));
  const numberedParents = new Set(
    stops
      .filter((stop) => stop.stop_id.startsWith("G") && stop.platform_code && stop.parent_station)
      .map((stop) => stop.parent_station),
  );
  const isHalte = (stop: RawStop | undefined) =>
    Boolean(
      stop &&
      stop.stop_id.startsWith("H") &&
      stop.location_type === 1 &&
      numberedParents.has(stop.stop_id),
    );
  const result: Record<string, StopClassification> = {};
  for (const stop of [...stops].sort((a, b) => a.stop_id.localeCompare(b.stop_id, "en"))) {
    const parent = stop.parent_station ? byId.get(stop.parent_station) : undefined;
    let kind: StopClassification["kind"] = "unknown";
    let rule = "stop-unknown";
    if (isHalte(stop)) {
      kind = "halte";
      rule = "stop-halte";
    } else if (stop.location_type === 0 && stop.stop_id.startsWith("G") && isHalte(parent)) {
      kind = "platform";
      rule = "stop-platform";
    } else if (
      stop.stop_id.startsWith("B") &&
      stop.location_type === 0 &&
      !stop.parent_station &&
      !stop.platform_code
    ) {
      kind = "roadside";
      rule = "stop-roadside";
    }
    if (stop.stop_lat === undefined || stop.stop_lon === undefined)
      return yield* new CatalogError({
        operation: "classifyStops",
        context: stop.stop_id,
        reason: "Missing coordinates",
      });
    result[namespace("stop", stop.stop_id)] = {
      id: namespace("stop", stop.stop_id),
      rawId: stop.stop_id,
      name: stop.stop_name,
      kind,
      parentId: stop.parent_station ? namespace("stop", stop.parent_station) : null,
      locationType: stop.location_type ?? 0,
      platformCode: stop.platform_code ?? null,
      latitude: stop.stop_lat,
      longitude: stop.stop_lon,
      enclosedBrt: kind === "unknown" ? null : kind === "halte" || kind === "platform",
      evidence: ["stop-fields", rule, ...(enrichments.stopEvidence[stop.stop_id] ?? [])],
      confidence: kind === "unknown" ? "low" : "medium",
    };
  }
  return result;
});

export const summarizeInfrastructure = Effect.fn("RouteCatalog.summarizeInfrastructure")(function* (
  ids: ReadonlyArray<string>,
  stops: Readonly<Record<string, StopClassification>>,
) {
  const stopIds = unique(ids);
  const counts = { halte: 0, platform: 0, roadside: 0, unknown: 0 };
  for (const id of stopIds) {
    const stop = stops[id];
    if (!stop)
      return yield* new CatalogError({
        operation: "infrastructure",
        context: id,
        reason: "Compiled stop absent from feed",
      });
    counts[stop.kind]++;
  }
  const enclosedCount = counts.halte + counts.platform;
  const totalStops = stopIds.length;
  const networkPosition =
    counts.unknown > 0 || totalStops === 0
      ? "indeterminate"
      : enclosedCount === totalStops
        ? "entirely"
        : enclosedCount === 0
          ? "outside"
          : "partly";
  return {
    ...counts,
    enclosedCount,
    totalStops,
    enclosedShare: totalStops ? enclosedCount / totalStops : 0,
    roadsideShare: totalStops ? counts.roadside / totalStops : 0,
    unknownShare: totalStops ? counts.unknown / totalStops : 0,
    networkPosition,
    stopIds,
  } as const;
});

export const distanceKm = (
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) => {
  const radians = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * radians) / 2) ** 2 +
    Math.cos(a.latitude * radians) *
      Math.cos(b.latitude * radians) *
      Math.sin(((b.longitude - a.longitude) * radians) / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};
