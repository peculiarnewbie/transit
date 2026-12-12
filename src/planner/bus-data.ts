import { Schema } from "effect";

/**
 * Compact passenger-facing projection of the dated official TransJakarta
 * feed. A pattern stop offset points into `stops`, so the planner can build a
 * graph without loading the much larger timetable and geometry artifacts.
 * Source order is preserved, including repeated stops in a loop.
 */
export const BusMode = Schema.Literals(["brt", "bus", "jak"]);
export type BusMode = typeof BusMode.Type;

const HexColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/));

export const BusStop = Schema.Struct({
  id: Schema.String.check(Schema.isNonEmpty()),
  name: Schema.String.check(Schema.isNonEmpty()),
  lat: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lon: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});
export interface BusStop extends Schema.Schema.Type<typeof BusStop> {}

export const BusWeekday = Schema.Literals([
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
]);
export type BusWeekday = typeof BusWeekday.Type;

export const BusService = Schema.Struct({
  days: Schema.Array(BusWeekday),
  start: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 604_800 })),
  end: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 604_800 })),
});
export interface BusService extends Schema.Schema.Type<typeof BusService> {}

export const BusTurn = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  outbound: Schema.String.check(Schema.isNonEmpty()),
  inbound: Schema.String.check(Schema.isNonEmpty()),
});
export interface BusTurn extends Schema.Schema.Type<typeof BusTurn> {}

export const BusPattern = Schema.Struct({
  headsign: Schema.String.check(Schema.isNonEmpty()),
  stops: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).check(
    Schema.isMinLength(2),
  ),
  noPickup: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  noDropoff: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  service: Schema.optionalKey(BusService),
  /** Stop-headsign changes, represented by their first pattern offset. */
  directions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        name: Schema.String.check(Schema.isNonEmpty()),
      }),
    ),
  ),
  /** Elapsed arrival seconds from the first stop, when the source is timed. */
  seconds: Schema.optionalKey(Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
  /** Typical interval between vehicles, in seconds. */
  headway: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  geometryId: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty())),
  turn: Schema.optionalKey(BusTurn),
});
export interface BusPattern extends Schema.Schema.Type<typeof BusPattern> {}

export const BusLine = Schema.Struct({
  code: Schema.String.check(Schema.isNonEmpty()),
  name: Schema.String.check(Schema.isNonEmpty()),
  mode: BusMode,
  color: HexColor,
  /** The source has a narrow operating calendar or a premium fare. */
  limited: Schema.optionalKey(Schema.Boolean),
  premium: Schema.optionalKey(Schema.Boolean),
  patterns: Schema.Array(BusPattern).check(Schema.isMinLength(1)),
});
export interface BusLine extends Schema.Schema.Type<typeof BusLine> {}

export const BusNetwork = Schema.Struct({
  version: Schema.String.check(Schema.isNonEmpty()),
  stops: Schema.Array(BusStop),
  lines: Schema.Array(BusLine),
});
export interface BusNetwork extends Schema.Schema.Type<typeof BusNetwork> {}
