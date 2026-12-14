import { Schema } from "effect";

/**
 * Compact, route-guide-facing projection of the route catalog
 * (`src/import/route-catalog`). The full catalog keeps provenance and raw
 * evidence; the guide only needs what ranking and filtering levers read.
 */

export const LineClass = /* @__PURE__ */ Schema.Literals([
  "brt-trunk",
  "brt-branch",
  "urban-feeder",
  "feeder-minibus",
  "commuter-regional",
  "premium",
  "tourist",
  "shuttle",
  "residential",
]);
export type LineClass = typeof LineClass.Type;
export const lineClasses: ReadonlyArray<LineClass> = LineClass.literals;

export const LineProfile = /* @__PURE__ */ (() =>
  Schema.Struct({
    lineClass: LineClass,
    fareIdr: Schema.NullOr(Schema.Number),
    premiumFare: Schema.Boolean,
    /** Runs on fewer than all seven days, per unexpired calendars. */
    limitedDays: Schema.Boolean,
    days: Schema.Array(Schema.String),
    /** Short daily service span or a very short service window (e.g. 05:00–06:00). */
    limitedHours: Schema.Boolean,
    firstStartSeconds: Schema.NullOr(Schema.Number),
    lastEndSeconds: Schema.NullOr(Schema.Number),
    /** Where the line runs relative to the enclosed BRT halte network (catalog's strict view). */
    halteNetwork: Schema.Literals(["entirely", "partly", "outside", "indeterminate"]),
    /** Stops classified as roadside; unclassified stops are counted separately, not as roadside. */
    roadsideStops: Schema.Int,
    unknownStops: Schema.Int,
  }))();
export interface LineProfile extends Schema.Schema.Type<typeof LineProfile> {}

/** h = enclosed halte, p = halte platform, r = roadside stop, u = unknown. */
export const StopInfrastructure = /* @__PURE__ */ Schema.Literals(["h", "p", "r", "u"]);
export type StopInfrastructure = typeof StopInfrastructure.Type;

export const GuideLineCatalog = /* @__PURE__ */ (() =>
  Schema.Struct({
    schemaVersion: Schema.Literal("1"),
    catalogVersion: Schema.String,
    networkSha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
    lines: Schema.Record(Schema.String, LineProfile),
    stops: Schema.Record(Schema.String, StopInfrastructure),
  }))();
export interface GuideLineCatalog extends Schema.Schema.Type<typeof GuideLineCatalog> {}

const stopCode = { halte: "h", platform: "p", roadside: "r", unknown: "u" } as const;

/** Structural subset of the full catalog read by the projection. */
export interface CatalogForGuide {
  readonly catalogVersion: string;
  readonly network: { readonly sha256: string };
  readonly routes: Readonly<
    Record<
      string,
      {
        readonly service: { readonly passengerClass: LineClass };
        readonly fare: { readonly amount: number | null; readonly premium: boolean | null };
        readonly operating: {
          readonly unexpiredDays: ReadonlyArray<string>;
          readonly firstStartSeconds: number | null;
          readonly lastEndSeconds: number | null;
          readonly limitedHours: boolean;
          readonly veryShortServiceWindow: boolean;
        };
        readonly infrastructure: {
          readonly networkPosition: "entirely" | "partly" | "outside" | "indeterminate";
          readonly roadside: number;
          readonly unknown: number;
        };
      }
    >
  >;
  readonly stops: Readonly<
    Record<string, { readonly kind: "halte" | "platform" | "roadside" | "unknown" }>
  >;
}

export const projectGuideLineCatalog = (catalog: CatalogForGuide): GuideLineCatalog => ({
  schemaVersion: "1",
  catalogVersion: catalog.catalogVersion,
  networkSha256: catalog.network.sha256,
  lines: Object.fromEntries(
    Object.entries(catalog.routes)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([routeId, route]) => [
        routeId,
        {
          lineClass: route.service.passengerClass,
          fareIdr: route.fare.amount,
          premiumFare: route.fare.premium === true,
          limitedDays:
            route.operating.unexpiredDays.length > 0 && route.operating.unexpiredDays.length < 7,
          days: route.operating.unexpiredDays,
          limitedHours: route.operating.limitedHours || route.operating.veryShortServiceWindow,
          firstStartSeconds: route.operating.firstStartSeconds,
          lastEndSeconds: route.operating.lastEndSeconds,
          halteNetwork: route.infrastructure.networkPosition,
          roadsideStops: route.infrastructure.roadside,
          unknownStops: route.infrastructure.unknown,
        } satisfies LineProfile,
      ]),
  ),
  stops: Object.fromEntries(
    Object.entries(catalog.stops)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([stopId, stop]) => [stopId, stopCode[stop.kind]]),
  ),
});
