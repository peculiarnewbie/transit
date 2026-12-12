import { Effect } from "effect";
import { walkDistance } from "./airport.js";
import {
  meters,
  walkLimits,
  type Itinerary,
  type NearbyStop,
  type Query,
  type Ride,
  type Station,
  type StopSuggestion,
} from "./model.js";
import type { Network, Pattern } from "./network.js";
import { inferredDetail } from "./places.js";

interface Candidate {
  stop: Station;
  distance: number;
}
interface Change {
  origin?: Candidate;
  destination?: Candidate;
}

const radiusLimit = Math.max(...walkLimits);
const maxChecks = 6;
const maxChoices = 2;

// A stop inside the walk limit can keep its original pin (zero gap).
// Scan forward for new destinations and backward for new origins. Propagate
// the smallest gap through rides, allowing only one footpath per transfer.
const connections = Effect.fn("Planner.nearbyConnections")(
  (network: Network, paths: readonly Pattern[], query: Query, reverse: boolean) =>
    Effect.sync(() => {
      const { walk, changes } = query.preferences;
      const from = reverse ? query.destination : query.origin;
      const to = reverse ? query.origin : query.destination;
      const direct = meters(from, to);
      const radius = Math.min(radiusLimit, direct);
      const nearer = (a: Candidate | undefined, b: Candidate | undefined) =>
        !a || (b && b.distance < a.distance) ? b : a;
      let prior = network.stops.map((stop) => {
        const distance = walkDistance(from, stop);
        if (distance <= radius) return { stop, distance: distance <= walk ? 0 : distance };
      });
      if (!prior.some(Boolean)) return [];
      const reached: (Candidate | undefined)[] = [];
      for (let round = 0; round <= changes; round++) {
        for (const path of paths) {
          let riding: Candidate | undefined;
          const board = reverse ? path.noDropoff : path.noPickup;
          const alight = reverse ? path.noPickup : path.noDropoff;
          for (let n = 0; n < path.stops.length; n++) {
            const pos = reverse ? path.stops.length - 1 - n : n;
            const i = path.stops[pos]!;
            if (riding && !alight.includes(pos)) reached[i] = nearer(reached[i], riding);
            if (prior[i] && !board.includes(pos)) riding = nearer(riding, prior[i]);
          }
        }
        if (round === changes) break;
        prior = reached.slice();
        reached.forEach((seed, i) => {
          if (!seed) return;
          for (const { distance, to } of network.links[i] ?? []) {
            if (distance <= walk) prior[to] = nearer(prior[to], seed);
          }
        });
      }
      const candidates: Change[] = [];
      reached.forEach((seed, i) => {
        if (!seed) return;
        const stop = network.stops[i]!;
        const distance = walkDistance(to, stop);
        if (distance <= walk || distance > radius || distance + seed.distance >= direct) return;
        const change = { stop, distance };
        const other = seed.distance ? seed : undefined;
        candidates.push(
          reverse ? { origin: change, destination: other } : { origin: other, destination: change },
        );
      });
      return candidates;
    }),
);

const gap = (c: Change) => (c.origin?.distance ?? 0) + (c.destination?.distance ?? 0);
const pair = (c: Change) => Number(!!c.origin && !!c.destination);
const suggestion = ({ stop, distance }: Candidate, ride: Ride): NearbyStop => ({
  place: { ...stop, detail: inferredDetail(stop) },
  distance,
  line: {
    code: ride.code,
    name: ride.name,
    color: ride.color,
    mode: ride.mode,
    mapCode: ride.mapCode,
  },
});

// Reachability is optimistic about repeated lines. Confirm the actual first
// and last stop with the same search a tap will run, including its filters.
export const suggestStops = Effect.fn("Planner.suggestStops")(function* (
  network: Network,
  paths: readonly Pattern[],
  query: Query,
  plan: (query: Query) => Effect.Effect<readonly Itinerary[]>,
) {
  const choices: StopSuggestion[] = [];
  if (!paths.length || query.preferences.walk >= radiusLimit) return choices;
  // Keep the shortcut for a map feature named after a station, provided
  // that the station is nearby and actually has a usable connection.
  const sameName = (c: Change) =>
    Number(
      (c.origin !== undefined && c.origin.stop.name === query.origin.name) ||
        (c.destination !== undefined && c.destination.stop.name === query.destination.name),
    );
  yield* Effect.yieldNow;
  const candidates = [
    ...(yield* connections(network, paths, query, true)),
    ...(yield* connections(network, paths, query, false)),
  ].sort((a, b) => pair(a) - pair(b) || sameName(b) - sameName(a) || gap(a) - gap(b));
  const checked = new Set<string>();
  for (const candidate of candidates) {
    const { origin, destination } = candidate;
    if (choices.length && pair(candidate)) break;
    const key = (origin?.stop.id ?? "") + "|" + (destination?.stop.id ?? "");
    if (checked.has(key)) continue;
    if (
      choices.some(
        (choice) =>
          (origin && choice.origin?.place.name === origin.stop.name) ||
          (destination && choice.destination?.place.name === destination.stop.name),
      )
    )
      continue;
    checked.add(key);
    // Give new plans and autocomplete messages priority between checks.
    yield* Effect.yieldNow;
    const journeys = yield* plan({
      ...query,
      deeper: false,
      origin: origin?.stop ?? query.origin,
      destination: destination?.stop ?? query.destination,
    });
    const trip = journeys.find(
      ({ rides }) =>
        (!origin || rides[0]?.stops[0]?.id === origin.stop.id) &&
        (!destination || rides.at(-1)?.stops.at(-1)?.id === destination.stop.id),
    );
    if (trip) {
      choices.push({
        route: trip.id,
        origin: origin && suggestion(origin, trip.rides[0]!),
        destination: destination && suggestion(destination, trip.rides.at(-1)!),
        minutes: trip.minutes,
      });
    }
    if (checked.size === maxChecks || choices.length === maxChoices) break;
  }
  return choices;
});
