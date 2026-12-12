import { Option, Schema } from "effect";
import { Preferences, Point, defaults } from "./model.js";
import type { PlannerPlace } from "./places.js";

const Place = Schema.Struct({
  ...Point.fields,
  id: Schema.String.check(Schema.isMaxLength(300)),
  name: Schema.NonEmptyString.check(Schema.isMaxLength(180)),
  detail: Schema.String.check(Schema.isMaxLength(300)),
});
const Trip = Schema.Struct({
  origin: Place,
  destination: Place,
  preferences: Preferences,
  route: Schema.optionalKey(Schema.String),
});
export interface Trip extends Schema.Schema.Type<typeof Trip> {}
export interface Draft {
  origin?: PlannerPlace;
  destination?: PlannerPlace;
  preferences: Preferences;
  route?: string;
}

export const sample: Trip = {
  origin: { id: "blok-m", name: "Blok M", detail: "TransJakarta", lat: -6.243312, lon: 106.80175 },
  destination: {
    id: "bundaran-hi",
    name: "Bundaran HI",
    detail: "Jakarta Pusat",
    lat: -6.19517,
    lon: 106.82304,
  },
  preferences: defaults,
};

const read = <A>(schema: Schema.ConstraintDecoder<A>, raw: string | null) => {
  try {
    return raw
      ? Option.getOrUndefined(Schema.decodeUnknownOption(schema)(JSON.parse(raw)))
      : undefined;
  } catch {
    return undefined;
  }
};

const readPlace = (raw: string | null): PlannerPlace | undefined => {
  const place = read(Place, raw);
  if (place || !raw) return place;
  // Older shared links encoded SelectedPlace as base64url JSON.
  try {
    const text = atob(raw.replaceAll("-", "+").replaceAll("_", "/"));
    const legacy = read(
      Schema.Struct({
        displayLabel: Schema.NonEmptyString,
        placeId: Schema.String,
        coordinate: Schema.Struct({ latitude: Point.fields.lat, longitude: Point.fields.lon }),
      }),
      new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0))),
    );
    if (legacy)
      return {
        id: legacy.placeId,
        name: legacy.displayLabel,
        detail: "Jakarta",
        lat: legacy.coordinate.latitude,
        lon: legacy.coordinate.longitude,
      };
  } catch {
    return undefined;
  }
};

export const fromQuery = (search: string, preferences: Preferences): Draft => {
  const q = new URLSearchParams(search);
  return {
    ...(q.has("dari") || q.has("ke")
      ? {
          origin: readPlace(q.get("dari")),
          destination: readPlace(q.get("ke")),
        }
      : sample),
    preferences: read(Preferences, q.get("options")) ?? preferences,
    route: q.get("route") ?? undefined,
  };
};

export const asQuery = (trip: Draft) => {
  const q = new URLSearchParams();
  q.set("dari", JSON.stringify(trip.origin ?? null));
  q.set("ke", JSON.stringify(trip.destination ?? null));
  q.set("options", JSON.stringify(trip.preferences));
  if (trip.route) q.set("route", trip.route);
  return "?" + q.toString();
};

export const readSettings = (storage?: Storage) => {
  try {
    return read(Preferences, (storage ?? localStorage).getItem("transit.settings")) ?? defaults;
  } catch {
    return defaults;
  }
};
export const readTrips = (kind: "recent" | "saved", storage?: Storage) => {
  try {
    return read(Schema.Array(Trip), (storage ?? localStorage).getItem("transit." + kind)) ?? [];
  } catch {
    return [];
  }
};
export const persist = (key: string, value: unknown, storage?: Storage) => {
  try {
    (storage ?? localStorage).setItem("transit." + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

const key = (place: PlannerPlace) => place.lat.toFixed(5) + "," + place.lon.toFixed(5);
export const sameTrip = (a: Trip, b: Trip) =>
  key(a.origin) === key(b.origin) && key(a.destination) === key(b.destination);
export const sameRoute = (a: Trip, b: Trip) => sameTrip(a, b) && a.route === b.route;
