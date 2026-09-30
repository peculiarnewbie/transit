import { Option, Schema } from "effect";

import { SelectedPlace } from "../../runtime/route-helper-contracts.js";

/**
 * Trip endpoints in the address bar, so a reload, a shared link, or the back
 * button restores the same trip. Places are self-describing because there is
 * no place-by-id lookup; an artifact change simply drops the stale endpoint.
 */

export const tripParameterNames = { origin: "dari", destination: "ke" } as const;

const toBase64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const fromBase64Url = (value: string) => {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
};

export const encodeTripPlace = (place: SelectedPlace): string => toBase64Url(JSON.stringify(place));

export const decodeTripPlace = (value: string | null): SelectedPlace | undefined => {
  if (value === null || value === "") return undefined;
  try {
    return Option.getOrUndefined(
      Schema.decodeUnknownOption(SelectedPlace)(JSON.parse(fromBase64Url(value))),
    );
  } catch {
    return undefined;
  }
};

export const tripSearchFor = (
  current: string,
  places: { readonly origin?: SelectedPlace; readonly destination?: SelectedPlace },
): string => {
  const parameters = new URLSearchParams(current);
  for (const kind of ["origin", "destination"] as const) {
    const place = places[kind];
    if (place === undefined) parameters.delete(tripParameterNames[kind]);
    else parameters.set(tripParameterNames[kind], encodeTripPlace(place));
  }
  const search = parameters.toString();
  return search === "" ? "" : `?${search}`;
};
