import {
  lineId,
  meters,
  type Itinerary,
  type Ride,
  type RouteChoice,
  type Station,
} from "./model.js";

const platformRadius = 75;
const walkingTolerance = 120;
export const samePlatform = (a: Station, b: Station) =>
  a.id === b.id || meters(a, b) <= platformRadius;

export const sharedStopBusTrip = (trip: Itinerary) =>
  trip.rides.length > 0 &&
  trip.rides.every(
    (ride, i) =>
      (ride.mode === "bus" || ride.mode === "brt") && (!i || ride.walkBefore <= platformRadius),
  );

// A change at a shared stop contributes one stop to the passenger's path.
// Keep every other visit, including a later return to a stop on a loop.
const busPath = (trip: Itinerary) =>
  trip.rides.flatMap((ride, i) => (i ? ride.stops.slice(1) : ride.stops));

// Input order sets the default option. Reuse the same grouping when merging
// expanded results, where a newly found line can lead an existing group.
export const groupBusRoutes = (ranked: readonly RouteChoice[]): RouteChoice[] => {
  const seen = new Set<string>();
  type Group = [Itinerary, ...Itinerary[]];
  const groups: Group[] = [];
  const paths = new Map<number, { stops: Station[]; options: Group }[]>();
  for (const choice of ranked) {
    for (const trip of choice.options ?? [choice]) {
      if (seen.has(trip.id)) continue;
      seen.add(trip.id);
      if (!sharedStopBusTrip(trip)) {
        groups.push([trip]);
        continue;
      }
      const stops = busPath(trip);
      const bucket = paths.get(stops.length) ?? [];
      const match = bucket.find(
        ({ stops: path, options }) =>
          options[0].rides.length === trip.rides.length &&
          Math.abs(options[0].walking - trip.walking) <= walkingTolerance &&
          path.every((stop, i) => {
            const other = stops[i];
            return other && samePlatform(stop, other);
          }),
      );
      if (match) {
        match.options.push(trip);
      } else {
        const options: Group = [trip];
        bucket.push({ stops, options });
        paths.set(stops.length, bucket);
        groups.push(options);
      }
    }
  }
  return groups.map((options) => (options.length === 1 ? options[0] : { ...options[0], options }));
};

export const routeForSelection = (choice: RouteChoice, id: string | undefined): RouteChoice => {
  if (!id || choice.id === id) return choice;
  const selected = choice.options?.find((option) => option.id === id);
  return selected ? { ...selected, options: choice.options } : choice;
};

// The lines that can take each leg of a grouped route: the shown option's line
// first, then the others in ranking order.
export const legChoices = (choice: RouteChoice): Ride[][] =>
  choice.rides.map((ride, i) => {
    const lines = [ride];
    const seen = new Set([lineId(ride)]);
    for (const option of choice.options ?? []) {
      const other = option.rides[i];
      if (!other || seen.has(lineId(other))) continue;
      seen.add(lineId(other));
      lines.push(other);
    }
    return lines;
  });

export const transferStops = (trip: Itinerary) =>
  trip.rides
    .slice(0, -1)
    .map((ride) => ride.stops.at(-1)?.name)
    .join(" · ");

// Where riders change in each option, the shown option's stops first.
export const transferChoices = (choice: RouteChoice): string[] => [
  ...new Set([choice, ...(choice.options ?? [])].map(transferStops)),
];
