import { Schema } from "effect";
import { ServiceDate } from "./service-calendar.js";
import { describe, expect, expectTypeOf, it } from "vitest";

import { PassengerPlaceId, PlaceSourceRecordId } from "../place/ids.js";
import { TransitPlaceId } from "../../discovery/transit/ids.js";
import { PlaceId, BoardingPointId } from "../../curation/model.js";
import { StopId, RouteId, RoutePatternId, TripId } from "./ids.js";

describe("domain identifier brands", () => {
  it("keeps entity IDs distinct at compile time and unchanged on the wire", () => {
    expectTypeOf<StopId>().not.toExtend<RouteId>();
    expectTypeOf<RouteId>().not.toExtend<TripId>();
    expectTypeOf<TripId>().not.toExtend<RoutePatternId>();
    expectTypeOf<PassengerPlaceId>().not.toExtend<TransitPlaceId>();
    expectTypeOf<PassengerPlaceId>().not.toExtend<PlaceSourceRecordId>();
    expectTypeOf<PlaceId>().not.toExtend<BoardingPointId>();
    expect(StopId.make("stop:one")).toBe("stop:one");
  });
});

it.each(["2026-02-29", "2026-02-30", "2026-13-01", "2026-00-01", "2026-04-31"])(
  "rejects impossible service date %s",
  (value) => {
    expect(() => Schema.decodeUnknownSync(ServiceDate)(value)).toThrow();
  },
);

it("accepts leap day without normalizing to another date", () => {
  expect(Schema.decodeUnknownSync(ServiceDate)("2024-02-29")).toBe("2024-02-29");
});
