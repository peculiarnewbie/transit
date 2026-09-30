import { Schema } from "effect";

/** WGS84 coordinate shared by the passenger APIs; kept standalone so clients avoid legacy contracts. */
export const Coordinate = Schema.Struct({
  longitude: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
  latitude: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
});
export interface Coordinate extends Schema.Schema.Type<typeof Coordinate> {}
