import { Context, Effect, Layer } from "effect";
import {
  lineId,
  meters,
  walkSeconds,
  type Itinerary,
  type Mode,
  type Query,
  type Ride,
  type RouteChoice,
  type Station,
  type StopSuggestion,
} from "./model.js";
import { walkDistance } from "./airport.js";
import { groupBusRoutes, samePlatform, sharedStopBusTrip } from "./route-choices.js";
import { suggestStops } from "./nearby.js";
import type { Network, Pattern } from "./network.js";

interface Label {
  readonly key: string;
  readonly score: number;
  readonly walking: number;
  readonly seconds: number;
  readonly previous?: Leg;
  readonly walk: number;
}
interface Leg {
  path: Pattern;
  start: number;
  end: number;
  before: Label;
}

type Frontier = Map<number, Label[]>;

// Keep the cheapest representative of each ordered set of lines, separately per
// round. A later, less convenient platform on the same line isn't an alternative.
const insert = (bucket: Label[], value: Label, width: number) => {
  const worst = bucket.at(-1);
  if (bucket.length >= width && worst && worst.score <= value.score) return;
  const existing = bucket.findIndex((entry) => entry.key === value.key);
  if (existing >= 0) {
    if ((bucket[existing]?.score ?? Infinity) <= value.score) return;
    bucket.splice(existing, 1);
  }
  let i = bucket.length;
  while (i > 0 && (bucket[i - 1]?.score ?? 0) > value.score) i--;
  bucket.splice(i, 0, value);
  if (bucket.length > width) bucket.pop();
};

const extend = (frontier: Frontier, index: number, label: Label, width: number) => {
  const bucket = frontier.get(index);
  if (bucket) insert(bucket, label, width);
  else frontier.set(index, [label]);
};

const connect = (from: Label, distance: number, weight: number): Label => ({
  ...from,
  walk: distance,
  walking: from.walking + distance,
  seconds: from.seconds + walkSeconds(distance),
  score: from.score + walkSeconds(distance) * weight,
});

const transferSeconds = 90;
const transferPenalty = 450;
const minimumChangeCost = transferSeconds + transferPenalty;

const originLabel: Label = { score: 0, seconds: 0, walking: 0, key: "", walk: 0 };

// Backward scan, ignoring line reuse, gives an optimistic cost to the destination
// from each boarding point with up to n more rides. This trims entire branches
// before we materialize any alternatives. A footpath can only follow a ride.
const bounds = (
  network: Network,
  paths: readonly Pattern[],
  destination: Float64Array,
  limit: number,
  walk: number,
  weight: number,
) => {
  const layers = [destination];
  let prior = destination;
  for (let n = 1; n < limit; n++) {
    const board = new Float64Array(destination.length).fill(Infinity);
    for (const path of paths) {
      let best = Infinity;
      for (let pos = path.stops.length - 1; pos >= 0; pos--) {
        const i = path.stops[pos];
        if (i === undefined) continue;
        const t = path.elapsed[pos] ?? 0;
        if (best < Infinity && !path.noPickup.includes(pos)) {
          board[i] = Math.min(board[i] ?? Infinity, best - t + path.wait);
        }
        if (!path.noDropoff.includes(pos)) best = Math.min(best, t + (prior[i] ?? Infinity));
      }
    }
    const next = prior.slice();
    for (let i = 0; i < board.length; i++) {
      const score = board[i] ?? Infinity;
      if (score === Infinity) continue;
      next[i] = Math.min(next[i] ?? Infinity, score);
      for (const link of network.links[i] ?? []) {
        if (link.distance <= walk)
          next[link.to] = Math.min(
            next[link.to] ?? Infinity,
            score + walkSeconds(link.distance) * weight,
          );
      }
    }
    layers.push(next);
    prior = next;
  }
  return layers;
};

// Some buses display the same number and leave the same platform in the
// same direction but skip the desired stop. Preserve this distinction even
// when several patterns have been grouped under one route card.
const skipsStop = ({ path, start, end }: Leg, stations: readonly Station[]) => {
  const destination = stations[path.stops[end] ?? -1]?.name;
  const next = stations[path.stops[start + 1] ?? -1]?.name;
  return path.variants?.some((variant) =>
    variant.stops.some(
      (id, i) =>
        id === path.stops[start] &&
        !variant.noPickup.includes(i) &&
        stations[variant.stops[i + 1] ?? -1]?.name === next &&
        !variant.stops.some(
          (stop, j) =>
            j > i && stations[stop]?.name === destination && !variant.noDropoff.includes(j),
        ),
    ),
  );
};

const present = (label: Label, stations: readonly Station[]): Itinerary => {
  const rides: Ride[] = [];
  let leg = label.previous;
  while (leg) {
    const { path, start, end, before } = leg;
    const stops = path.stops.slice(start, end + 1).flatMap((i) => stations[i] ?? []);
    let direction = path.headsign;
    if (path.turn) direction = start < path.turn.index ? path.turn.outbound : path.turn.inbound;
    for (const change of path.directions ?? []) {
      if (change.index > start) break;
      direction = change.name;
    }
    // Some loop feeds switch the displayed headsign one or two stops late.
    if (
      path.turn &&
      start >= path.turn.index &&
      (direction === stops[0]?.name || direction.startsWith(path.turn.outbound))
    )
      direction = path.turn.inbound;
    if (path.line.code === "krl-cikarang" && path.stops[0] === path.stops.at(-1)) {
      // A loop's terminal alone can point passengers the wrong way at Jatinegara.
      const next = stops[1];
      if (next && next.name !== direction) direction += " via " + next.name;
    }
    if (direction === stops[0]?.name) direction = stops.at(-1)?.name ?? direction;
    rides.unshift({
      ...path.line,
      ...(skipsStop(leg, stations) ? { checkStops: true } : {}),
      direction,
      stops,
      walkBefore: before.walk,
      seconds: (path.elapsed[end] ?? 0) - (path.elapsed[start] ?? 0),
      ...(path.geometryId ? { geometryId: path.geometryId } : {}),
    });
    leg = before.previous;
  }
  return {
    id: label.key || "walk",
    rides,
    walkAfter: label.walk,
    walking: label.walking,
    minutes: Math.max(1, Math.round(label.seconds / 60)),
  };
};

const asSubset = (shorter: string[], longer: string[]) => {
  let i = 0;
  for (const key of longer) if (key === shorter[i]) i++;
  return i === shorter.length;
};

// Avoid tacking a one-stop ride onto a trip the passenger could already take.
// Retain a transfer that genuinely saves time or a consequential walk.
const distinct = (ranked: Label[], stations: readonly Station[]) => {
  const accepted: { label: Label; lines: string[]; journey: Itinerary }[] = [];
  for (const label of ranked) {
    const lines = label.key
      .split("|")
      .filter(Boolean)
      .map((key) => (key === "krl:krl-nambo" ? "krl:krl-bogor" : key));
    if (
      accepted.some(
        (other) =>
          other.lines.length > 0 &&
          other.lines.length < lines.length &&
          other.label.walking <= label.walking + 120 &&
          other.label.seconds <= label.seconds + 60 &&
          asSubset(other.lines, lines),
      )
    )
      continue;
    // Don't ask someone to switch branches just to travel on the same trunk.
    let redundant = false;
    for (let leg = label.previous; leg?.before.previous; leg = leg.before.previous) {
      const prior = leg.before.previous;
      const destination = leg.path.stops[leg.end];
      const origin = prior.path.stops[prior.start];
      if (
        (leg.path.line.mode === "krl" || leg.path.line.mode === "lrt") &&
        prior.path.line.mode === leg.path.line.mode &&
        (prior.path.stops.slice(prior.end + 1).some((s) => s === destination) ||
          leg.path.stops.slice(0, leg.start).some((s) => s === origin))
      ) {
        redundant = true;
        break;
      }
    }
    if (redundant) continue;
    const journey = present(label, stations);
    if (
      journey.rides.length > 1 &&
      journey.rides.some((ride) => {
        const a = ride.stops[0],
          b = ride.stops.at(-1);
        return a && b && meters(a, b) < 130;
      }) &&
      accepted.length
    )
      continue;
    // Keep bus alternatives for grouping across transfer points below.
    // Other branches still need matching platforms on every individual ride.
    if (
      !sharedStopBusTrip(journey) &&
      accepted.some(
        ({ journey: other }) =>
          other.rides.length === journey.rides.length &&
          journey.rides.every((ride, i) => {
            const alt = other.rides[i];
            return (
              alt &&
              alt.mode === ride.mode &&
              alt.stops.length === ride.stops.length &&
              ride.stops.every((stop, j) => {
                const near = alt.stops[j];
                return near && samePlatform(near, stop);
              })
            );
          }),
      )
    )
      continue;
    accepted.push({ label, lines, journey });
  }
  return accepted.map((entry) => entry.journey);
};

const enabledPaths = (network: Network, p: Query["preferences"]) =>
  network.patterns.filter(
    ({ line }) => p.modes.includes(line.mode) && !p.avoid.includes(lineId(line)),
  );

/**
 * Round-based, time-independent transit search. A route is scanned once
 * per ride count, independent of how many origin stops feed it. Subtracting
 * the boarding time along a pattern makes the ordering of on-board labels
 * valid at every later stop. Alight before boarding to handle repeated stops.
 */
const scan = (network: Network, query: Query): RouteChoice[] => {
  const { preferences: p, deeper } = query;
  const paths = enabledPaths(network, p);
  const maxRides = p.changes + 1;
  const width = deeper ? 16 : 4;
  const weight = p.sort === "walk" ? 5 : 1.45;
  const complete = new Map<string, Label>();
  let frontier: Frontier = new Map();
  const egress = new Float64Array(network.stops.length).fill(Infinity);
  network.stops.forEach((station, index) => {
    const access = walkDistance(query.origin, station);
    if (access <= p.walk) frontier.set(index, [connect(originLabel, access, weight)]);
    const end = walkDistance(query.destination, station);
    if (end <= p.walk) egress[index] = end;
  });
  const direct = walkDistance(query.origin, query.destination);
  if (direct <= p.walk) complete.set("", connect(originLabel, direct, weight));
  if (frontier.size === 0 || paths.length === 0 || !egress.some(Number.isFinite))
    return distinct([...complete.values()], network.stops);
  const remaining = bounds(
    network,
    paths,
    egress.map((m) => walkSeconds(m) * weight),
    maxRides,
    p.walk,
    weight,
  );
  const budget = (best: number) => best * (deeper ? 1.85 : 1.55) + (deeper ? 900 : 540);
  let best = complete.get("")?.score ?? Infinity;
  let cutoff = budget(best);
  for (let round = 1; round <= maxRides && frontier.size; round++) {
    const after = remaining[maxRides - round];
    const arrivals: Frontier = new Map();
    for (const path of paths) {
      const onBoard: Label[] = [];
      const key = "|" + lineId(path.line) + "|";
      const wait = path.wait;
      const change = round === 1 ? 0 : transferSeconds;
      const penalty =
        (path.line.limited ? 300 : 0) +
        (path.line.premium ? 360 : 0) +
        (round === 1 ? 0 : transferPenalty);
      for (let pos = 0; pos < path.stops.length; pos++) {
        const i = path.stops[pos];
        if (i === undefined) continue;
        const elapsed = path.elapsed[pos] ?? 0;
        const tail = after?.[i] ?? Infinity;
        if (tail < Infinity && !path.noDropoff.includes(pos)) {
          for (const riding of onBoard) {
            const score = riding.score + elapsed;
            if (score + tail > cutoff) break;
            const previous = riding.previous;
            if (!previous) continue;
            const arrived: Label = {
              ...riding,
              score,
              seconds: riding.seconds + elapsed,
              previous: { ...previous, end: pos },
            };
            const end = egress[i] ?? Infinity;
            if (end < Infinity) {
              const finished = connect(arrived, end, weight);
              if (finished.score < (complete.get(finished.key)?.score ?? Infinity)) {
                complete.set(finished.key, finished);
                best = Math.min(best, finished.score);
                cutoff = budget(best);
              }
            }
            if (round < maxRides && score + minimumChangeCost < cutoff)
              extend(arrivals, i, arrived, width);
          }
        }
        const here = frontier.get(i);
        if (!here || path.noPickup.includes(pos)) continue;
        for (const before of here) {
          if (before.key.includes(key)) continue;
          const increment = wait + change - elapsed;
          insert(
            onBoard,
            {
              key: before.key + key,
              score: before.score + increment + penalty,
              seconds: before.seconds + increment,
              walking: before.walking,
              walk: 0,
              previous: { before, path, start: pos, end: pos },
            },
            width,
          );
        }
      }
    }
    frontier = new Map();
    for (const [i, bucket] of arrivals) {
      for (const arrival of bucket) {
        if (arrival.score + minimumChangeCost > cutoff) break;
        extend(frontier, i, arrival, width);
        for (const link of network.links[i] ?? []) {
          if (link.distance > p.walk) continue;
          const next = connect(arrival, link.distance, weight);
          if (next.score + minimumChangeCost <= cutoff) extend(frontier, link.to, next, width);
        }
      }
    }
  }
  const ranked = [...complete.values()]
    .filter((label) => !label.previous || label.score <= cutoff)
    .sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
  const trips = distinct(ranked, network.stops);
  if (p.sort === "walk") trips.sort((a, b) => a.walking - b.walking);
  const journeys = groupBusRoutes(trips);
  return p.sort === "best" ? diversify(journeys) : journeys;
};

// Always lead with the best score. Give simpler journeys and different
// corridors a chance before presenting near-identical feeder substitutions.
const diversify = (ranked: RouteChoice[]) => {
  const first = ranked[0];
  if (!first || ranked.length < 2) return ranked;
  const choices = [first];
  const reasonable = ranked.filter((item) => item.minutes <= first.minutes * 1.7 + 5);
  const signatures = new Set(choices.map(corridor));
  const addChoice = (item: RouteChoice) => {
    const signature = corridor(item);
    if (signatures.has(signature)) return;
    signatures.add(signature);
    choices.push(item);
  };

  // Offer simple, low-walking alternatives before a more complicated
  // itinerary that saves only a few metres on foot.
  const fewestRides = reasonable.reduce(
    (n, item) => Math.min(n, item.rides.length),
    first.rides.length,
  );
  const simple = reasonable
    .filter((item) => item.rides.length === fewestRides)
    .sort((a, b) => a.walking - b.walking || a.minutes - b.minutes);
  for (const item of simple) {
    if (choices.length >= 3) break;
    addChoice(item);
  }

  // Prefer a different interchange with no extra changes before complex variants.
  const comparable = reasonable.filter((item) => item.rides.length <= first.rides.length);
  for (const item of [...comparable, ...reasonable]) {
    if (choices.length >= 5) break;
    addChoice(item);
  }
  return [...choices, ...ranked.filter((item) => !choices.includes(item))];
};
const corridor = (trip: Itinerary) =>
  trip.rides
    .map(
      (r, i) =>
        (i === 0 ? "" : r.stops[0]?.name) + (r.mode === "brt" || r.mode === "bus" ? "bus" : r.mode),
    )
    .join("|");

const busMode = (mode: Mode) => mode === "brt" || mode === "bus" || mode === "jak";
export const search = Effect.fn("Planner.search")((network: Network, query: Query) =>
  Effect.sync(() => {
    const journeys = scan(network, query);
    const { preferences } = query;
    // A fast train can prune an entire bus corridor (and vice versa).
    // On expansion also look for a viable alternative in each absent family.
    if (query.deeper && journeys.length && !journeys.some((j) => j.id === "walk")) {
      for (const bus of [true, false]) {
        const modes = preferences.modes.filter((m) => busMode(m) === bus);
        if (!modes.length || journeys.some((j) => j.rides.every((r) => busMode(r.mode) === bus)))
          continue;
        const alternative = scan(network, {
          ...query,
          deeper: false,
          preferences: { ...preferences, modes },
        })[0];
        if (alternative) journeys.splice(3, 0, alternative);
      }
    }
    if (preferences.sort === "walk") journeys.sort((a, b) => a.walking - b.walking);
    if (preferences.sort === "changes") journeys.sort((a, b) => a.rides.length - b.rides.length);
    return journeys;
  }),
);

export class JourneyPlanner extends Context.Service<
  JourneyPlanner,
  {
    readonly plan: (query: Query) => Effect.Effect<readonly RouteChoice[]>;
    readonly nearby: (query: Query) => Effect.Effect<readonly StopSuggestion[]>;
  }
>()("JourneyPlanner") {}

export const plannerLayer = (network: Network) =>
  Layer.succeed(
    JourneyPlanner,
    JourneyPlanner.of({
      plan: (query) => search(network, query),
      nearby: (query) =>
        suggestStops(network, enabledPaths(network, query.preferences), query, (q) =>
          search(network, q),
        ),
    }),
  );
