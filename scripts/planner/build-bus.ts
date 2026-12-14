import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Effect, Schema } from "effect";
import { Catalog } from "../../src/import/route-catalog/schema.js";
import { NetworkSnapshot } from "../../src/domain/transit/network-snapshot.js";
import { loopDirectionFor } from "../../src/route-guide/graph.js";
import {
  BusNetwork,
  type BusLine,
  type BusMode,
  type BusNetwork as BusNetworkValue,
  type BusPattern,
} from "../../src/planner/bus-data.js";

export class BusBuildError extends Schema.TaggedErrorClass<BusBuildError>()(
  "PlannerBus.BuildError",
  {
    operation: Schema.String,
    context: Schema.String,
    reason: Schema.String,
  },
) {}

/**
 * Keep these defaults visible in the generated artifact when a source route
 * omits a colour. The production TransJakarta snapshot has a six-digit colour
 * for every route, but a fallback keeps fixture and future source builds valid.
 */
const fallbackColors: Record<BusMode, string> = {
  brt: "#d62126",
  bus: "#0072bc",
  jak: "#f7941d",
};

const modeFor = (
  passengerClass: Catalog["routes"][string]["service"]["passengerClass"],
): BusMode =>
  passengerClass === "brt-trunk" || passengerClass === "brt-branch"
    ? "brt"
    : passengerClass === "feeder-minibus"
      ? "jak"
      : "bus";

const colorFor = (color: string | undefined, mode: BusMode): string =>
  color !== undefined && /^[0-9a-f]{6}$/i.test(color)
    ? `#${color.toLowerCase()}`
    : fallbackColors[mode];

const isScheduledForPattern = (
  pattern: NetworkSnapshot["patterns"][number],
  trip: NetworkSnapshot["trips"][number],
  activeServiceIds: ReadonlySet<string>,
) => {
  if (trip.availability._tag !== "Scheduled" || !activeServiceIds.has(trip.serviceId)) return false;
  const stopTimes = trip.availability.stopTimes;
  return (
    stopTimes.length === pattern.stopIds.length &&
    stopTimes.every(
      (stopTime, index) =>
        stopTime.sequence === index && stopTime.stopId === pattern.stopIds[index],
    )
  );
};

const directionTurn = (
  stopIds: NetworkSnapshot["patterns"][number]["stopIds"],
  headsign: string,
  stopsById: ReadonlyMap<string, NetworkSnapshot["stops"][number]>,
) => {
  const loop = loopDirectionFor(stopIds, headsign, stopsById);
  return loop === undefined || loop.onlyAtSequences !== undefined
    ? undefined
    : {
        index: loop.turnaroundSequence,
        outbound: loop.outboundLabel,
        inbound: loop.returnLabel,
      };
};

type PatternDraft = Omit<BusPattern, "stops"> & {
  readonly stopIds: readonly NetworkSnapshot["stops"][number]["id"][];
  readonly turnHeadsign: string;
};

const directionsFor = (stopTimes: ReadonlyArray<{ readonly stopHeadsign?: string }>) => {
  const directions: Array<{ index: number; name: string }> = [];
  for (const [index, stopTime] of stopTimes.entries()) {
    const name = stopTime.stopHeadsign?.trim();
    if (name !== undefined && name !== "" && directions.at(-1)?.name !== name)
      directions.push({ index, name });
  }
  return directions;
};

const typicalHeadwayFor = (
  trips: ReadonlyArray<NetworkSnapshot["trips"][number]>,
): number | undefined => {
  const windows = trips.flatMap((trip) =>
    trip.availability._tag === "Scheduled" ? trip.availability.frequencyWindows : [],
  );
  if (windows.length === 0) return undefined;
  const sorted = [...windows].sort((left, right) => left.headwaySeconds - right.headwaySeconds);
  const totalDuration = sorted.reduce(
    (total, window) => total + Math.max(1, window.endSeconds - window.startSeconds),
    0,
  );
  let elapsed = 0;
  for (const window of sorted) {
    elapsed += Math.max(1, window.endSeconds - window.startSeconds);
    if (elapsed * 2 >= totalDuration) return window.headwaySeconds;
  }
  return sorted.at(-1)?.headwaySeconds;
};

const weekdayOrder = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

const serviceFor = (
  trips: ReadonlyArray<NetworkSnapshot["trips"][number]>,
  calendarsById: ReadonlyMap<string, NetworkSnapshot["calendars"][number]>,
): NonNullable<BusPattern["service"]> | undefined => {
  const windows = trips.flatMap((trip) =>
    trip.availability._tag === "Scheduled" ? trip.availability.frequencyWindows : [],
  );
  const first = windows[0];
  if (
    first === undefined ||
    first.endSeconds <= first.startSeconds ||
    !windows.every(
      (window) =>
        window.startSeconds === first.startSeconds && window.endSeconds === first.endSeconds,
    )
  )
    return undefined;

  const days = new Set<(typeof weekdayOrder)[number]>();
  for (const trip of trips) {
    if (trip.availability._tag !== "Scheduled") return undefined;
    const calendar = calendarsById.get(trip.serviceId);
    if (calendar === undefined) return undefined;
    for (const day of calendar.activeWeekdays) days.add(day);
  }
  const orderedDays = weekdayOrder.filter((day) => days.has(day));
  if (orderedDays.length === 0) return undefined;
  return { days: orderedDays, start: first.startSeconds, end: first.endSeconds };
};

const project = (network: NetworkSnapshot, catalog: Catalog, version: string): BusNetworkValue => {
  const patternsByRoute = new Map<string, Array<NetworkSnapshot["patterns"][number]>>();
  for (const pattern of network.patterns) {
    const values = patternsByRoute.get(pattern.routeId) ?? [];
    values.push(pattern);
    patternsByRoute.set(pattern.routeId, values);
  }
  const tripsByPattern = new Map<string, Array<NetworkSnapshot["trips"][number]>>();
  for (const trip of network.trips) {
    const values = tripsByPattern.get(trip.patternId) ?? [];
    values.push(trip);
    tripsByPattern.set(trip.patternId, values);
  }
  const stopsById = new Map<string, NetworkSnapshot["stops"][number]>(
    network.stops.map((stop) => [stop.id, stop]),
  );
  const calendarsById = new Map<string, NetworkSnapshot["calendars"][number]>(
    network.calendars.map((calendar) => [calendar.id, calendar]),
  );
  const snapshotDate = new Date(network.generatedAt.epochMilliseconds).toISOString().slice(0, 10);
  const activeServiceIds = new Set(
    network.calendars
      .filter(
        (calendar) =>
          calendar.endDate >= snapshotDate ||
          calendar.exceptions.some(
            (exception) => exception.operation === "Add" && exception.date >= snapshotDate,
          ),
      )
      .map((calendar) => calendar.id),
  );
  const draftsByRoute = new Map<
    string,
    { route: NetworkSnapshot["routes"][number]; patterns: PatternDraft[] }
  >();
  const usedStopIds = new Set<string>();

  for (const route of network.routes) {
    const catalogRoute = catalog.routes[route.id];
    const routePatterns = patternsByRoute.get(route.id) ?? [];
    if (
      catalogRoute === undefined ||
      catalogRoute.operating.unexpiredDays.length === 0 ||
      catalogRoute.operating.windows.length === 0 ||
      routePatterns.length === 0
    )
      continue;

    const patterns: PatternDraft[] = [];
    for (const pattern of routePatterns) {
      const firstStopId = pattern.stopIds[0];
      const lastStopId = pattern.stopIds.at(-1);
      if (
        firstStopId === undefined ||
        lastStopId === undefined ||
        pattern.stopIds.length < 2 ||
        pattern.stopIds.some(
          (stopId) =>
            stopsById.get(stopId) === undefined ||
            stopsById.get(stopId)?.location._tag !== "Placed",
        )
      )
        continue;
      const scheduledTrips = (tripsByPattern.get(pattern.id) ?? []).filter((trip) =>
        isScheduledForPattern(pattern, trip, activeServiceIds),
      );
      if (scheduledTrips.length === 0) continue;

      const tripsByHeadsign = new Map<
        string,
        {
          readonly headsign: string;
          readonly directions: ReadonlyArray<{ readonly index: number; readonly name: string }>;
          readonly turnHeadsign: string;
          readonly trips: Array<NetworkSnapshot["trips"][number]>;
        }
      >();
      for (const trip of scheduledTrips) {
        if (trip.availability._tag !== "Scheduled") continue;
        const directions = directionsFor(trip.availability.stopTimes);
        const headsign =
          directions.at(-1)?.name ||
          trip.headsign?.trim() ||
          `${stopsById.get(firstStopId)?.name ?? "Origin"} → ${stopsById.get(lastStopId)?.name ?? "Destination"}`;
        const turnHeadsign = trip.headsign?.trim() || headsign;
        const key = JSON.stringify({ headsign, directions });
        const group = tripsByHeadsign.get(key);
        if (group === undefined)
          tripsByHeadsign.set(key, { headsign, directions, turnHeadsign, trips: [trip] });
        else group.trips.push(trip);
      }

      for (const { headsign, directions, turnHeadsign, trips } of tripsByHeadsign.values()) {
        const noPickup = new Set<number>();
        const noDropoff = new Set<number>();
        for (const trip of trips) {
          if (trip.availability._tag !== "Scheduled") continue;
          trip.availability.stopTimes.forEach((stopTime, index) => {
            if (stopTime.pickupPolicy === "Forbidden") noPickup.add(index);
            if (stopTime.dropOffPolicy === "Forbidden") noDropoff.add(index);
          });
        }
        for (const stopId of pattern.stopIds) usedStopIds.add(stopId);
        const representative = trips[0];
        const seconds =
          representative?.availability._tag === "Scheduled"
            ? (() => {
                const firstArrival = representative.availability.stopTimes[0]?.arrivalSeconds;
                return firstArrival === undefined
                  ? undefined
                  : representative.availability.stopTimes.map((stopTime) =>
                      Math.max(0, stopTime.arrivalSeconds - firstArrival),
                    );
              })()
            : undefined;
        const headway = typicalHeadwayFor(trips);
        const service = serviceFor(trips, calendarsById);
        const turn = directionTurn(pattern.stopIds, turnHeadsign, stopsById);
        patterns.push({
          headsign,
          stopIds: pattern.stopIds,
          noPickup: [...noPickup].sort((a, b) => a - b),
          noDropoff: [...noDropoff].sort((a, b) => a - b),
          ...(directions.length === 0 ? {} : { directions }),
          ...(seconds === undefined ? {} : { seconds }),
          ...(headway === undefined ? {} : { headway }),
          ...(service === undefined ? {} : { service }),
          ...(pattern.geometryId === undefined ? {} : { geometryId: pattern.geometryId }),
          ...(turn === undefined ? {} : { turn }),
          turnHeadsign,
        });
      }
    }
    if (patterns.length > 0) draftsByRoute.set(route.id, { route, patterns });
  }

  const stopIds = [...usedStopIds].sort((a, b) => a.localeCompare(b, "en"));
  const stops = stopIds.flatMap((id) => {
    const stop = stopsById.get(id);
    if (stop === undefined || stop.location._tag !== "Placed") return [];
    return [
      { id: stop.id, name: stop.name, lat: stop.location.latitude, lon: stop.location.longitude },
    ];
  });
  const stopIndex = new Map(stops.map((stop, index) => [stop.id, index]));
  const lines: BusLine[] = [...draftsByRoute.values()]
    .sort((left, right) =>
      (left.route.shortName ?? left.route.id).localeCompare(
        right.route.shortName ?? right.route.id,
        "en",
        { numeric: true, sensitivity: "base" },
      ),
    )
    .map(({ route, patterns: routePatterns }) => {
      const catalogRoute = catalog.routes[route.id];
      const mode = modeFor(catalogRoute?.service.passengerClass ?? "urban-feeder");
      const patterns = routePatterns
        .flatMap((pattern) => {
          const indices = pattern.stopIds.flatMap((stopId) => {
            const index = stopIndex.get(stopId);
            return index === undefined ? [] : [index];
          });
          return indices.length === pattern.stopIds.length
            ? [
                {
                  headsign: pattern.headsign,
                  stops: indices,
                  noPickup: pattern.noPickup,
                  noDropoff: pattern.noDropoff,
                  ...(pattern.directions === undefined ? {} : { directions: pattern.directions }),
                  ...(pattern.seconds === undefined ? {} : { seconds: pattern.seconds }),
                  ...(pattern.headway === undefined ? {} : { headway: pattern.headway }),
                  ...(pattern.service === undefined ? {} : { service: pattern.service }),
                  ...(pattern.geometryId === undefined ? {} : { geometryId: pattern.geometryId }),
                  ...(pattern.turn === undefined ? {} : { turn: pattern.turn }),
                } satisfies BusPattern,
              ]
            : [];
        })
        .sort((left, right) => left.headsign.localeCompare(right.headsign, "en"));
      const limited =
        catalogRoute?.operating.limitedHours === true ||
        catalogRoute?.operating.veryShortServiceWindow === true ||
        catalogRoute?.operating.hasShortTripWindow === true ||
        catalogRoute?.operating.nominalDays.length !== 7;
      const premium = catalogRoute?.fare.premium === true;
      return {
        code: route.shortName ?? route.id,
        name: route.longName ?? route.shortName ?? route.id,
        mode,
        color: colorFor(route.color, mode),
        ...(limited ? { limited: true } : {}),
        ...(premium ? { premium: true } : {}),
        patterns,
      } satisfies BusLine;
    });

  return { version, stops, lines };
};

export const projectBusNetwork = Effect.fn("PlannerBus.project")(function* (input: {
  readonly network: NetworkSnapshot;
  readonly catalog: Catalog;
  readonly version: string;
}) {
  return yield* Effect.succeed(project(input.network, input.catalog, input.version));
});

export const buildBusNetwork = Effect.fn("PlannerBus.build")(function* (input: {
  readonly network: unknown;
  readonly catalog: unknown;
  readonly version: string;
}) {
  const network = yield* Schema.decodeUnknownEffect(NetworkSnapshot)(input.network).pipe(
    Effect.mapError(
      (error) =>
        new BusBuildError({ operation: "decode", context: "network", reason: String(error) }),
    ),
  );
  const catalog = yield* Schema.decodeUnknownEffect(Catalog)(input.catalog).pipe(
    Effect.mapError(
      (error) =>
        new BusBuildError({ operation: "decode", context: "catalog", reason: String(error) }),
    ),
  );
  return yield* Schema.decodeUnknownEffect(BusNetwork)(
    yield* projectBusNetwork({ network, catalog, version: input.version }),
  ).pipe(
    Effect.mapError(
      (error) =>
        new BusBuildError({ operation: "validate", context: "projection", reason: String(error) }),
    ),
  );
});

const readJson = Effect.fn("PlannerBus.readJson")(function* (path: string) {
  const bytes = yield* Effect.tryPromise({
    try: () => readFile(path),
    catch: (error) =>
      new BusBuildError({ operation: "read", context: path, reason: String(error) }),
  });
  return yield* Effect.try({
    try: () => JSON.parse(bytes.toString("utf8")) as unknown,
    catch: (error) =>
      new BusBuildError({ operation: "parse", context: path, reason: String(error) }),
  });
});

const run = Effect.gen(function* () {
  const networkPath =
    process.argv[2] ?? "public/artifacts/bus-transjakarta-20260630-v2.network.json";
  const catalogPath =
    process.argv[3] ?? "public/artifacts/route-catalog/transjakarta-20260630-v2-catalog-v1.json";
  const outputPath = process.argv[4] ?? "public/artifacts/planner/bus.json";
  const version = process.argv[5] ?? "transjakarta-20260630-v2-planner-v1";
  const result = yield* buildBusNetwork({
    network: yield* readJson(networkPath),
    catalog: yield* readJson(catalogPath),
    version,
  });
  yield* Effect.tryPromise({
    try: async () => {
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, `${JSON.stringify(result)}\n`, "utf8");
    },
    catch: (error) =>
      new BusBuildError({ operation: "write", context: outputPath, reason: String(error) }),
  });
  return {
    outputPath,
    version: result.version,
    lines: result.lines.length,
    stops: result.stops.length,
  };
});

if (process.argv[1]?.endsWith("build-bus.ts")) {
  Effect.runPromise(run)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
