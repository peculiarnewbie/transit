import { Effect, Schema } from "effect";
import { walkDistance } from "./airport.js";
import type { BusNetwork, BusPattern } from "./bus-data.js";
import { meters, type Line, type Mode, type Station } from "./model.js";

export interface RailLine extends Line {
  readonly seconds?: readonly (readonly number[])[];
  readonly patterns: readonly (readonly Station[])[];
}

export interface Pattern {
  readonly variants?: readonly BusPattern[];
  readonly line: Line;
  readonly headsign: string;
  readonly stops: readonly number[];
  readonly noPickup: readonly number[];
  readonly noDropoff: readonly number[];
  readonly elapsed: readonly number[];
  readonly wait: number;
  readonly directions?: readonly { readonly index: number; readonly name: string }[];
  readonly geometryId?: string;
  readonly turn?: { readonly index: number; readonly outbound: string; readonly inbound: string };
}
export interface Network {
  readonly stops: readonly Station[];
  readonly patterns: readonly Pattern[];
  readonly links: readonly (readonly Link[])[];
}
export interface Link {
  readonly to: number;
  readonly distance: number;
}

export class PlannerError extends Schema.TaggedErrorClass<PlannerError>()("PlannerError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

// Seconds for travel between stops + dwell, then one expected wait per boarding.
// These are planning assumptions. No times or headways are inferred from the wall clock.
const speeds: Record<Mode, number> = {
  brt: 25,
  bus: 20,
  jak: 17,
  mrt: 50,
  lrt: 48,
  krl: 52,
  airport: 25,
};
export const boardingSeconds: Record<Mode, number> = {
  brt: 270,
  bus: 390,
  jak: 300,
  mrt: 270,
  lrt: 420,
  krl: 450,
  airport: 900,
};

const profile = (stops: readonly Station[], order: readonly number[], mode: Mode) => {
  const elapsed: number[] = [];
  let previous: Station | undefined;
  let seconds = 0;
  for (const index of order) {
    const stop = stops[index];
    if (!stop) throw new RangeError("Missing pattern stop " + index);
    if (previous) {
      const rail = mode === "mrt" || mode === "krl" || mode === "lrt" || mode === "airport";
      const travel = (meters(previous, stop) * (rail ? 1.04 : 1.14) * 3.6) / speeds[mode];
      seconds += Math.round(travel + (rail ? 28 : 16));
    }
    elapsed.push(seconds);
    previous = stop;
  }
  return elapsed;
};

export const transferRadius = 500;

// Only one footpath is allowed between rides. No chaining short links to evade the walk limit.
const footpaths = (stops: readonly Station[]) => {
  const cells = new Map<number, number[]>();
  const links = stops.map((): Link[] => []);
  stops.forEach((stop, i) => {
    const cell = Math.floor(stop.lat * 200) * 100_000 + Math.floor(stop.lon * 200);
    for (const row of [-100_000, 0, 100_000]) {
      for (const col of [-1, 0, 1]) {
        for (const j of cells.get(cell + row + col) ?? []) {
          const other = stops[j];
          if (!other) continue;
          const distance = walkDistance(stop, other);
          if (distance <= transferRadius) {
            links[i]?.push({ to: j, distance });
            links[j]?.push({ to: i, distance });
          }
        }
      }
    }
    const bucket = cells.get(cell) ?? [];
    bucket.push(i);
    cells.set(cell, bucket);
  });
  return links;
};

export const buildNetwork = Effect.fn("Planner.buildNetwork")(function* (
  bus: BusNetwork,
  rail: readonly RailLine[],
) {
  return yield* Effect.try({
    try: (): Network => {
      const stops = [...bus.stops];
      const patterns: Pattern[] = [];
      for (const { patterns: paths, ...line } of bus.lines) {
        for (const path of paths) {
          const estimate = profile(stops, path.stops, line.mode);
          const published = path.seconds;
          // Ignore malformed, placeholder or non-monotone source timings.
          const timed =
            published &&
            published.length === estimate.length &&
            published.every((t, i) => !i || t > (published[i - 1] ?? 0));
          const wait = path.headway
            ? Math.max(60, Math.round(path.headway / 2))
            : boardingSeconds[line.mode];
          const service = path.service;
          const routed = service
            ? {
                ...line,
                service,
                limited: service.days.length < 7 || service.end - service.start < 10 * 3600,
              }
            : line;
          patterns.push({
            ...path,
            variants: paths,
            line: routed,
            wait,
            elapsed: timed ? published : estimate,
          });
        }
      }
      const indices = new Map(stops.map((stop, i) => [stop.id, i]));
      for (const { patterns: paths, seconds, ...line } of rail) {
        for (const [p, path] of paths.entries()) {
          const order = path.map((station) => {
            const existing = indices.get(station.id);
            if (existing !== undefined) return existing;
            const index = stops.push(station) - 1;
            indices.set(station.id, index);
            return index;
          });
          patterns.push({
            line,
            wait: line.code === "skytrain" ? 300 : boardingSeconds[line.mode],
            stops: order,
            headsign: path.at(-1)?.name ?? line.name,
            elapsed: seconds?.[p] ?? profile(stops, order, line.mode),
            noPickup: [],
            noDropoff: [],
          });
        }
      }
      return { stops, patterns, links: footpaths(stops) };
    },
    catch: (cause) => new PlannerError({ operation: "index transit network", cause }),
  });
});
