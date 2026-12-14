import { Schema } from "effect";
import type { PlannerPlace } from "./places.js";
import type { BusService } from "./bus-data.js";

export const Mode = Schema.Literals(["brt", "bus", "jak", "mrt", "krl", "lrt", "airport"]);
export type Mode = typeof Mode.Type;
export const Point = Schema.Struct({
  lat: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lon: Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});
export interface Point extends Schema.Schema.Type<typeof Point> {}

export const walkLimits = [300, 600, 1000, 1500, 2000, 3000, 4000, 5000] as const;
export const Preferences = Schema.Struct({
  modes: Schema.Array(Mode),
  walk: Schema.Literals(walkLimits),
  changes: Schema.Literals([0, 1, 2, 3]),
  sort: Schema.Literals(["best", "walk", "changes"]),
  avoid: Schema.Array(Schema.String),
});
export interface Preferences extends Schema.Schema.Type<typeof Preferences> {}
export const defaults: Preferences = {
  modes: ["brt", "bus", "mrt", "krl", "lrt", "airport"],
  walk: 2000,
  changes: 3,
  sort: "best",
  avoid: [],
};

const Endpoint = Schema.Struct({ ...Point.fields, name: Schema.optionalKey(Schema.String) });
export const Query = Schema.Struct({
  origin: Endpoint,
  destination: Endpoint,
  preferences: Preferences,
  deeper: Schema.Boolean,
});
export interface Query extends Schema.Schema.Type<typeof Query> {}

export interface Station extends Point {
  readonly id: string;
  readonly name: string;
}
export interface Line {
  readonly mode: Mode;
  readonly code: string;
  readonly mapCode?: string;
  readonly name: string;
  readonly color: string;
  readonly service?: BusService;
  readonly limited?: boolean;
  readonly premium?: boolean;
}
export interface Ride extends Line {
  readonly checkStops?: boolean;
  readonly direction: string;
  readonly stops: readonly Station[];
  readonly seconds: number;
  readonly walkBefore: number;
  readonly geometryId?: string;
}
export interface Itinerary {
  readonly id: string;
  readonly rides: readonly Ride[];
  readonly walkAfter: number;
  readonly walking: number;
  readonly minutes: number;
}

export interface RouteChoice extends Itinerary {
  /** Complete trips in ranked order, including the default shown on the card. */
  readonly options?: readonly Itinerary[];
}

export interface NearbyStop {
  readonly place: PlannerPlace;
  readonly distance: number;
  readonly line: Line;
}
export interface StopSuggestion {
  readonly route: string;
  readonly origin?: NearbyStop;
  readonly destination?: NearbyStop;
  readonly minutes: number;
}

export type ResponseMessage =
  | { type: "ready"; stops: readonly Station[] }
  | { type: "suggestions"; id: number; matches: readonly PlannerPlace[]; pending: boolean }
  | { type: "examples"; places: ReadonlyMap<string, PlannerPlace> }
  | { type: "results"; id: number; journeys: readonly RouteChoice[] }
  | { type: "nearby"; id: number; choices: readonly StopSuggestion[] }
  | { type: "failure"; id?: number };

export const RequestMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("plan"), id: Schema.Int, query: Query }),
  Schema.Struct({ type: Schema.Literal("suggest"), id: Schema.Int, text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("examples") }),
]);
export type RequestMessage = Schema.Schema.Type<typeof RequestMessage>;

// A local equirectangular projection around Jakarta, to within ~1% across the region.
export const meters = (a: Point, b: Point) =>
  Math.round(Math.hypot((a.lat - b.lat) * 111_195, (a.lon - b.lon) * 110_545));
export const walkSeconds = (distance: number) => distance / 1.2;
export const lineId = (line: Line) => line.mode + ":" + line.code;

export const withMode = (prefs: Preferences, mode: Mode) => ({
  ...prefs,
  modes: prefs.modes.includes(mode)
    ? prefs.modes.filter((m) => m !== mode)
    : [...prefs.modes, mode],
});
