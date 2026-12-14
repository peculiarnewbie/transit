import { describe, expect, it } from "vitest";

import { defaults, type Preferences } from "./model.js";
import {
  asQuery,
  fromQuery,
  persist,
  readSettings,
  readTrips,
  sample,
  sameRoute,
  sameTrip,
  type Draft,
  type Trip,
} from "./trips.js";

const preferences: Preferences = {
  modes: ["mrt", "krl"],
  walk: 600,
  changes: 1,
  sort: "changes",
  avoid: ["TransJakarta koridor 1", "日本語"],
};

const place = (overrides: Partial<typeof sample.origin> = {}) => ({
  id: "place:東京",
  name: "東京駅 🚉",
  detail: "Stasiun · Jakarta? 日本語",
  lat: -6.1951739,
  lon: 106.8214547,
  ...overrides,
});

const draft: Draft = {
  origin: place({ id: "place:origin", name: "Dukuh Atas — BNI" }),
  destination: place({ id: "place:destination", name: "Grand Indonesia" }),
  preferences,
  route: "mrt-north-south",
};

const makeStorage = (initial: Readonly<Record<string, string>> = {}): Storage => {
  const values = new Map(Object.entries(initial));
  return {
    get length(): number {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
};

const legacyPlace = (label: string, id: string) => ({
  placeId: id,
  displayLabel: label,
  resultKind: "Landmark",
  artifactVersion: "places-v1",
  coordinate: { latitude: -6.1754, longitude: 106.8272 },
});

const encodeLegacy = (value: unknown): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

describe("planner trip URL state", () => {
  it("round-trips Unicode endpoints, preferences, and a selected route", () => {
    const encoded = asQuery(draft);
    const decoded = fromQuery(encoded, defaults);

    expect(decoded).toEqual(draft);
    expect(encoded).toContain("%E");
    expect(encoded).toContain("route=mrt-north-south");
  });

  it("round-trips the expanded five-kilometre walking preference", () => {
    const wideWalking = { ...draft, preferences: { ...preferences, walk: 5000 as const } };

    expect(defaults.walk).toBe(2000);
    expect(fromQuery(asQuery(wideWalking), defaults)).toEqual(wideWalking);
  });

  it("uses the sample trip when neither endpoint parameter is present", () => {
    const decoded = fromQuery("?lang=id", preferences);

    expect(decoded.origin).toEqual(sample.origin);
    expect(decoded.destination).toEqual(sample.destination);
    expect(decoded.preferences).toEqual(preferences);
    expect(decoded.route).toBeUndefined();
  });

  it("preserves an explicitly empty endpoint instead of falling back to the sample", () => {
    const decoded = fromQuery("?dari=null&ke=null", preferences);

    expect(decoded.origin).toBeUndefined();
    expect(decoded.destination).toBeUndefined();
    expect(decoded.preferences).toEqual(preferences);
  });

  it("accepts older base64url SelectedPlace links", () => {
    const origin = encodeLegacy(legacyPlace("Stasiun Kota — 東京", "place:legacy:kota"));
    const destination = encodeLegacy(legacyPlace("Monas", "place:legacy:monas"));
    const decoded = fromQuery(`?dari=${origin}&ke=${destination}`, defaults);

    expect(decoded.origin).toEqual({
      id: "place:legacy:kota",
      name: "Stasiun Kota — 東京",
      detail: "Jakarta",
      lat: -6.1754,
      lon: 106.8272,
    });
    expect(decoded.destination).toEqual({
      id: "place:legacy:monas",
      name: "Monas",
      detail: "Jakarta",
      lat: -6.1754,
      lon: 106.8272,
    });
  });

  it("drops malformed endpoint and preference values without throwing", () => {
    const decoded = fromQuery(
      `?dari=${encodeURIComponent("not-json")}&ke=${encodeURIComponent(JSON.stringify({ lat: 91 }))}&options=${encodeURIComponent(JSON.stringify({ ...preferences, walk: 999 }))}`,
      preferences,
    );

    expect(decoded.origin).toBeUndefined();
    expect(decoded.destination).toBeUndefined();
    expect(decoded.preferences).toEqual(preferences);
  });
});

describe("planner local persistence", () => {
  it("persists valid settings and recent trips through the browser storage boundary", () => {
    const storage = makeStorage();
    const trip: Trip = {
      origin: place({ id: "place:origin" }),
      destination: place({ id: "place:destination" }),
      preferences: { ...preferences, walk: 5000 },
      route: "krl-bogor",
    };

    expect(persist("settings", preferences, storage)).toBe(true);
    expect(readSettings(storage)).toEqual(preferences);
    expect(persist("recent", [trip], storage)).toBe(true);
    expect(readTrips("recent", storage)).toEqual([trip]);
  });

  it("falls back for invalid settings and rejects invalid saved trip entries", () => {
    const storage = makeStorage({
      "transit.settings": JSON.stringify({ ...preferences, modes: ["unofficial"] }),
      "transit.saved": JSON.stringify([
        {
          ...sample,
          origin: { ...sample.origin, lat: 91 },
        },
      ]),
    });
    expect(readSettings(storage)).toEqual(defaults);
    expect(readTrips("saved", storage)).toEqual([]);
  });

  it("returns safe fallbacks when storage is unavailable or throws", () => {
    const unavailable: Storage = {
      get length(): number {
        throw new Error("storage blocked");
      },
      clear: () => undefined,
      getItem: () => {
        throw new Error("storage blocked");
      },
      key: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error("storage blocked");
      },
    };
    expect(readSettings(unavailable)).toEqual(defaults);
    expect(readTrips("recent", unavailable)).toEqual([]);
    expect(persist("settings", preferences, unavailable)).toBe(false);
  });
});

describe("planner trip identity", () => {
  it("compares endpoints by rounded coordinates and routes by route id", () => {
    const first: Trip = {
      origin: place({ id: "one", lat: -6.19517391, lon: 106.82145471 }),
      destination: place({ id: "two", lat: -6.218612, lon: 106.8025541 }),
      preferences,
      route: "mrt-north-south",
    };
    const samePlaces: Trip = {
      ...first,
      origin: place({ id: "renamed", lat: -6.19517394, lon: 106.82145474 }),
      destination: place({ id: "also-renamed", lat: -6.21861204, lon: 106.80255414 }),
      route: "bus-1",
    };
    const differentOrigin: Trip = {
      ...samePlaces,
      origin: place({ id: "farther", lat: -6.1952, lon: 106.8215 }),
    };

    expect(sameTrip(first, samePlaces)).toBe(true);
    expect(sameRoute(first, samePlaces)).toBe(false);
    expect(sameRoute(first, { ...first })).toBe(true);
    expect(sameTrip(first, differentOrigin)).toBe(false);
  });
});
