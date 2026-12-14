import { describe, expect, it } from "vitest";

import { PassengerPlaceId } from "../../domain/place/ids.js";
import type { SelectedPlace } from "../../runtime/route-helper-contracts.js";
import { decodeTripPlace, encodeTripPlace, tripSearchFor } from "./trip-url.js";

const monas: SelectedPlace = {
  placeId: PassengerPlaceId.make("place:landmark:monas"),
  displayLabel: "Monumen Nasional — Jakarta Pusat",
  resultKind: "Landmark",
  artifactVersion: "places-v1",
  coordinate: { latitude: -6.1754, longitude: 106.8272 },
};

describe("trip URL", () => {
  it("round-trips a selected place, including non-ASCII labels", () => {
    expect(decodeTripPlace(encodeTripPlace(monas))).toEqual(monas);
  });

  it("drops malformed or foreign values", () => {
    expect(decodeTripPlace(null)).toBeUndefined();
    expect(decodeTripPlace("not base64 json")).toBeUndefined();
    expect(decodeTripPlace(encodeTripPlace({ ...monas, resultKind: "Planet" } as never))).toBe(
      undefined,
    );
  });

  it("writes trip endpoints while keeping unrelated parameters", () => {
    const search = tripSearchFor("?lang=id&dari=old", { destination: monas });
    const parameters = new URLSearchParams(search);
    expect(parameters.get("lang")).toBe("id");
    expect(parameters.has("dari")).toBe(false);
    expect(decodeTripPlace(parameters.get("ke"))).toEqual(monas);
    expect(tripSearchFor("?dari=old", {})).toBe("");
  });
});
