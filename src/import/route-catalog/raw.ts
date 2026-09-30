import { Effect, Schema } from "effect";
import { strFromU8, unzipSync } from "fflate";
import { decodeTable } from "../gtfs/csv.js";
import { RawRoute, RawStop, RawTrip, RawStopTime, RawShapePoint, RawAgency } from "../gtfs/raw.js";
import { catalogError } from "./errors.js";

const Text = Schema.String.check(Schema.isNonEmpty());
const Int = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const Bit = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 1 }),
);
export const DateString = Schema.String.check(
  Schema.isPattern(/^\d{8}$/),
  Schema.makeFilter((value) => {
    const d = new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00Z`);
    return (
      Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10).replaceAll("-", "") === value
    );
  }),
);
export const TimeString = Schema.String.check(Schema.isPattern(/^\d{2,}:[0-5]\d:[0-5]\d$/));
const Calendar = Schema.Struct({
  service_id: Text,
  monday: Bit,
  tuesday: Bit,
  wednesday: Bit,
  thursday: Bit,
  friday: Bit,
  saturday: Bit,
  sunday: Bit,
  start_date: DateString,
  end_date: DateString,
}).check(Schema.makeFilter((row) => row.end_date >= row.start_date));
const CalendarDate = Schema.Struct({
  service_id: Text,
  date: DateString,
  exception_type: Schema.NumberFromString.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 1, maximum: 2 }),
  ),
});
export const Frequency = Schema.Struct({
  trip_id: Text,
  start_time: TimeString,
  end_time: TimeString,
  headway_secs: Int.check(Schema.isGreaterThan(0)),
  exact_times: Schema.optionalKey(Bit),
});
const Fare = Schema.Struct({
  fare_id: Text,
  price: Int,
  currency_type: Text,
  payment_method: Bit,
  transfers: Schema.optionalKey(Int.check(Schema.isLessThanOrEqualTo(2))),
  transfer_duration: Schema.optionalKey(Int),
});
const FareRule = Schema.Struct({
  fare_id: Text,
  route_id: Schema.optionalKey(Text),
  origin_id: Schema.optionalKey(Text),
  destination_id: Schema.optionalKey(Text),
  contains_id: Schema.optionalKey(Text),
});
const RouteList = Schema.Struct({
  route_id: Text,
  trip_id: Text,
  direction_id: Bit,
  stop_headsign: Schema.optionalKey(Text),
  start_time: TimeString,
  end_time: TimeString,
});

export const readFeed = Effect.fn("RouteCatalog.readFeed")(function* (bytes: Uint8Array) {
  const files = yield* Effect.try({
    try: () => unzipSync(bytes),
    catch: catalogError("unzip", "GTFS archive"),
  });
  const read = Effect.fn("RouteCatalog.decodeTable")(function* <A>(
    name: string,
    schema: Schema.ConstraintDecoder<A>,
    requiredColumns: ReadonlyArray<string>,
  ) {
    const file = files[`${name}.txt`];
    return yield* decodeTable({
      table: name,
      input: file ? strFromU8(file) : "",
      schema,
      requiredColumns,
    }).pipe(Effect.mapError(catalogError("decodeTable", name)));
  });
  return {
    agencies: yield* read("agency", RawAgency, ["agency_timezone"]),
    routes: yield* read("routes", Schema.Struct({ ...RawRoute.fields, route_desc: Text }), [
      "route_id",
      "route_desc",
    ]),
    stops: yield* read("stops", RawStop, [
      "stop_id",
      "stop_name",
      "location_type",
      "parent_station",
      "platform_code",
    ]),
    trips: yield* read("trips", RawTrip, ["trip_id", "route_id", "service_id"]),
    stopTimes: yield* read("stop_times", RawStopTime, ["trip_id", "stop_id", "stop_sequence"]),
    shapes: yield* read("shapes", RawShapePoint, [
      "shape_id",
      "shape_pt_sequence",
      "shape_pt_lat",
      "shape_pt_lon",
    ]),
    calendars: yield* read("calendar", Calendar, ["service_id", "start_date", "end_date"]),
    calendarDates: yield* read("calendar_dates", CalendarDate, [
      "service_id",
      "date",
      "exception_type",
    ]),
    frequencies: yield* read("frequencies", Frequency, [
      "trip_id",
      "start_time",
      "end_time",
      "headway_secs",
    ]),
    fares: yield* read("fare_attributes", Fare, [
      "fare_id",
      "price",
      "currency_type",
      "payment_method",
      "transfers",
    ]),
    fareRules: yield* read("fare_rules", FareRule, ["fare_id", "route_id"]),
    routeList: yield* read("route_list", RouteList, [
      "route_id",
      "trip_id",
      "start_time",
      "end_time",
    ]),
  };
});
export type Feed = Effect.Success<ReturnType<typeof readFeed>>;
