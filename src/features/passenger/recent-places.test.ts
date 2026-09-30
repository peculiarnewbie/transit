import { describe, expect, it } from "vitest";

import { PassengerPlaceId } from "../../domain/place/ids.js";
import type { SelectedPlace } from "../../runtime/route-helper-contracts.js";
import { readRecentPlaces, rememberRecentPlace } from "./recent-places.js";

const memoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
};

const place = (name: string, overrides: Partial<SelectedPlace> = {}): SelectedPlace => ({
  placeId: PassengerPlaceId.make(`place:${name}`),
  displayLabel: name,
  resultKind: "TransitPlace",
  artifactVersion: "places-v1",
  ...overrides,
});

describe("recent places", () => {
  it("keeps the newest distinct named places first", () => {
    const storage = memoryStorage();
    for (const name of ["Blok M", "Harmoni", "Blok M"]) rememberRecentPlace(place(name), storage);
    expect(readRecentPlaces("places-v1", storage).map((entry) => entry.displayLabel)).toEqual([
      "Blok M",
      "Harmoni",
    ]);
  });

  it("skips map and device points and hides other artifact versions", () => {
    const storage = memoryStorage();
    rememberRecentPlace(place("Titik", { resultKind: "MapPoint" }), storage);
    rememberRecentPlace(place("Ragunan"), storage);
    expect(readRecentPlaces("places-v1", storage).map((entry) => entry.displayLabel)).toEqual([
      "Ragunan",
    ]);
    expect(readRecentPlaces("places-v2", storage)).toEqual([]);
  });

  it("ignores corrupt storage", () => {
    const storage = memoryStorage();
    storage.setItem("transit:recent-places:v1", "{not json");
    expect(readRecentPlaces("places-v1", storage)).toEqual([]);
  });
});
