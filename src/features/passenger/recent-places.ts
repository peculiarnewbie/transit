import { Option, Schema } from "effect";

import { SelectedPlace } from "../../runtime/route-helper-contracts.js";

const storageKey = "transit:recent-places:v1";
const maximumRecentPlaces = 6;
const RecentPlaces = Schema.Array(SelectedPlace);

const storage = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** Recently chosen named places for the current places artifact. */
export const readRecentPlaces = (
  placesArtifactVersion: string,
  target: Storage | undefined = storage(),
): ReadonlyArray<SelectedPlace> => {
  const raw = target?.getItem(storageKey);
  if (raw === null || raw === undefined) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  return Option.getOrElse(Schema.decodeUnknownOption(RecentPlaces)(parsed), () => []).filter(
    (place) => place.artifactVersion === placesArtifactVersion,
  );
};

export const rememberRecentPlace = (
  place: SelectedPlace,
  target: Storage | undefined = storage(),
): void => {
  if (place.resultKind === "MapPoint" || place.resultKind === "DeviceCoordinate") return;
  if (target === undefined) return;
  const previous = readRecentPlaces(place.artifactVersion, target).filter(
    (entry) => entry.placeId !== place.placeId,
  );
  try {
    target.setItem(storageKey, JSON.stringify([place, ...previous].slice(0, maximumRecentPlaces)));
  } catch {
    // Private browsing or a full quota only loses the convenience list.
  }
};
