import { Schema } from "effect";

export const GeocodeQuery = Schema.Struct({
  q: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
  lat: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 }))),
  lng: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 }))),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
});
export interface GeocodeQuery extends Schema.Schema.Type<typeof GeocodeQuery> {}

export const GeocodeHit = Schema.Struct({
  name: Schema.String,
  housenumber: Schema.optionalKey(Schema.String),
  city: Schema.optionalKey(Schema.String),
  district: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  osm_key: Schema.optionalKey(Schema.String),
  osm_value: Schema.optionalKey(Schema.String),
  lat: Schema.Number,
  lng: Schema.Number,
  score: Schema.Number,
});
export interface GeocodeHit extends Schema.Schema.Type<typeof GeocodeHit> {}

export const GeocodeResponse = Schema.Struct({
  query: Schema.String,
  tookMs: Schema.Number,
  hits: Schema.Array(GeocodeHit),
});
export interface GeocodeResponse extends Schema.Schema.Type<typeof GeocodeResponse> {}

export const GeocoderShardMeta = Schema.Struct({
  cc: Schema.String,
  data_date: Schema.String,
  entries: Schema.Number,
  words: Schema.Number,
  strings: Schema.Number,
  house_numbers: Schema.Number,
  bbox: Schema.Array(Schema.Number),
});
export interface GeocoderShardMeta extends Schema.Schema.Type<typeof GeocoderShardMeta> {}

export const GeocoderHealth = Schema.Struct({
  status: Schema.Literal("ready"),
  shard: GeocoderShardMeta,
  shardBytes: Schema.Number,
  wasmMemoryBytes: Schema.Number,
  loadMs: Schema.Number,
});
export interface GeocoderHealth extends Schema.Schema.Type<typeof GeocoderHealth> {}

export class GeocoderError extends Schema.TaggedErrorClass<GeocoderError>()(
  "Geocoder.OperationError",
  {
    operation: Schema.String,
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}
