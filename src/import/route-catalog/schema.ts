import { Schema } from "effect";

export const Count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const IsoDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));
const Sha256 = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Positive = Schema.Number.check(Schema.isGreaterThan(0));
const Share = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
export const Confidence = Schema.Literals(["high", "medium", "low"]);
export const StopKind = Schema.Literals(["halte", "platform", "roadside", "unknown"]);
export const PassengerClass = Schema.Literals([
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
export const Evidence = Schema.Struct({
  sources: Schema.Array(Schema.String),
  rule: Schema.String,
  confidence: Confidence,
  url: Schema.NullOr(Schema.String),
  retrievedOn: Schema.NullOr(IsoDate),
});
export interface Evidence extends Schema.Schema.Type<typeof Evidence> {}
const Refs = Schema.Array(Schema.String).check(Schema.isMinLength(1));
export const StopClassification = Schema.Struct({
  id: Schema.String,
  rawId: Schema.String,
  name: Schema.String,
  kind: StopKind,
  parentId: Schema.NullOr(Schema.String),
  locationType: Count,
  platformCode: Schema.NullOr(Schema.String),
  latitude: Schema.Number,
  longitude: Schema.Number,
  enclosedBrt: Schema.NullOr(Schema.Boolean),
  evidence: Refs,
  confidence: Confidence,
});
export interface StopClassification extends Schema.Schema.Type<typeof StopClassification> {}
export const ServiceCalendar = Schema.Struct({
  serviceId: Schema.String,
  days: Schema.Array(Schema.String),
  startDate: Schema.NullOr(Schema.String),
  endDate: Schema.NullOr(Schema.String),
  expired: Schema.Boolean,
  exceptions: Schema.Array(Schema.Struct({ date: Schema.String, type: Schema.Literals([1, 2]) })),
});
export const FrequencyWindow = Schema.Struct({
  tripId: Schema.String,
  serviceId: Schema.String,
  startSeconds: Count,
  endSeconds: Count,
  headwaySeconds: Positive,
  exactTimes: Schema.Literals([0, 1]),
});
export const RouteEntry = Schema.Struct({
  id: Schema.String,
  identity: Schema.Struct({
    rawId: Schema.String,
    shortName: Schema.String,
    longName: Schema.String,
    color: Schema.NullOr(Schema.String),
    corridorFamily: Schema.NullOr(Schema.String),
    variantToken: Schema.NullOr(Schema.String),
    variantMeaning: Schema.NullOr(Schema.String),
  }),
  service: Schema.Struct({ rawClass: Schema.String, passengerClass: PassengerClass }),
  fare: Schema.Struct({
    status: Schema.Literals(["known", "missing"]),
    amount: Schema.NullOr(Count),
    currency: Schema.NullOr(Schema.String),
    free: Schema.NullOr(Schema.Boolean),
    premium: Schema.NullOr(Schema.Boolean),
    products: Schema.Array(
      Schema.Struct({
        fareId: Schema.String,
        amount: Count,
        currency: Schema.String,
        paymentMethod: Schema.Literals([0, 1]),
        transfers: Schema.NullOr(Count),
        transferMeaning: Schema.String,
        transferDurationSeconds: Schema.NullOr(Count),
        originId: Schema.NullOr(Schema.String),
        destinationId: Schema.NullOr(Schema.String),
        containsId: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  operating: Schema.Struct({
    timezone: Schema.String,
    calendars: Schema.Array(ServiceCalendar),
    nominalDays: Schema.Array(Schema.String),
    unexpiredDays: Schema.Array(Schema.String),
    dayPattern: Schema.String,
    windows: Schema.Array(FrequencyWindow),
    firstStartSeconds: Schema.NullOr(Count),
    lastEndSeconds: Schema.NullOr(Count),
    minHeadwaySeconds: Schema.NullOr(Positive),
    typicalHeadwaySeconds: Schema.NullOr(Positive),
    veryShortServiceWindow: Schema.Boolean,
    hasShortTripWindow: Schema.Boolean,
    limitedHours: Schema.Boolean,
    scheduledOnlyTripIds: Schema.Array(Schema.String),
  }),
  infrastructure: Schema.Struct({
    totalStops: Count,
    halte: Count,
    platform: Count,
    roadside: Count,
    unknown: Count,
    enclosedCount: Count,
    enclosedShare: Share,
    roadsideShare: Share,
    unknownShare: Share,
    networkPosition: Schema.Literals(["entirely", "partly", "outside", "indeterminate"]),
    stopIds: Schema.Array(Schema.String),
  }),
  topology: Schema.Struct({
    patternCount: Count,
    closedPatternCount: Count,
    form: Schema.Literals(["loop", "linear", "mixed", "unknown"]),
    termini: Schema.Array(
      Schema.Struct({
        patternId: Schema.String,
        firstStopId: Schema.String,
        lastStopId: Schema.String,
        firstName: Schema.String,
        lastName: Schema.String,
        closed: Schema.Boolean,
      }),
    ),
    headsigns: Schema.Array(Schema.String),
    advertisedTermini: Schema.Array(Schema.String),
    shapes: Schema.Array(Schema.Struct({ shapeId: Schema.String, lengthKm: Schema.Number })),
    minLengthKm: Schema.NullOr(Schema.Number),
    maxLengthKm: Schema.NullOr(Schema.Number),
  }),
  qualityFlags: Schema.Array(Schema.String),
  provenance: Schema.Struct({
    identity: Refs,
    service: Refs,
    fare: Refs,
    operating: Refs,
    infrastructure: Refs,
    topology: Refs,
    qualityFlags: Refs,
  }),
});
export interface RouteEntry extends Schema.Schema.Type<typeof RouteEntry> {}
export const Catalog = Schema.Struct({
  schemaVersion: Schema.Literal("1"),
  catalogVersion: Schema.String,
  assessedOn: IsoDate,
  network: Schema.Struct({
    artifact: Schema.String,
    schemaVersion: Schema.String,
    generatedAt: Schema.String,
    sha256: Sha256,
  }),
  source: Schema.Struct({
    archive: Schema.String,
    sha256: Sha256,
    enrichmentsSha256: Sha256,
  }),
  evidence: Schema.Record(Schema.String, Evidence),
  audit: Schema.Struct({
    rawRouteCount: Count,
    compiledRouteCount: Count,
    rawStopCount: Count,
    routeListRows: Count,
    routeListUnknownTripIds: Schema.Array(Schema.String),
    routeListWindowMismatchTripIds: Schema.Array(Schema.String),
    stopStructureCounts: Schema.Record(Schema.String, Count),
    unusedCalendarIds: Schema.Array(Schema.String),
    expiredCalendarIds: Schema.Array(Schema.String),
    fareProducts: Schema.Array(
      Schema.Struct({
        fareId: Schema.String,
        amount: Count,
        currency: Schema.String,
        assignedRouteCount: Count,
      }),
    ),
    calendarDateRows: Count,
  }),
  routes: Schema.Record(Schema.String, RouteEntry),
  stops: Schema.Record(Schema.String, StopClassification),
});
export interface Catalog extends Schema.Schema.Type<typeof Catalog> {}

export const Enrichments = Schema.Struct({
  assessedOn: IsoDate,
  catalogVersion: Schema.String,
  evidence: Schema.Record(Schema.String, Evidence),
  variants: Schema.Record(Schema.String, Schema.Struct({ meaning: Schema.String, evidence: Refs })),
  stopEvidence: Schema.Record(Schema.String, Refs),
});
export interface Enrichments extends Schema.Schema.Type<typeof Enrichments> {}
