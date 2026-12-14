import { Effect, Fiber, Schema } from "effect";

import { examples } from "./examples.js";
import { localPlace, searchPlaces, type PlannerPlace } from "./places.js";
import { passengerNetwork } from "./passenger-network.js";
import { RequestMessage, type ResponseMessage, type Station } from "./model.js";
import { PlannerError } from "./network.js";
import { JourneyPlanner, plannerLayer } from "./search.js";

const send = (message: ResponseMessage) => self.postMessage(message);
let stops: readonly Station[] = [];
let layer: ReturnType<typeof plannerLayer> | undefined;
let lookup: AbortController | undefined;
let checking: Fiber.Fiber<void> | undefined;
let previous: readonly PlannerPlace[] = [];

const start = Effect.fn("Planner.start")(function* () {
  const data = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch("/artifacts/planner/bus.json", { signal });
      if (!response.ok) throw new Error("Network response " + response.status);
      return response.json();
    },
    catch: (cause) => new PlannerError({ operation: "read bus network", cause }),
  });
  const network = yield* passengerNetwork(data);
  layer = plannerLayer(network);
  stops = network.stops;
  send({ type: "ready", stops });
});

const handle = Effect.fn("Planner.handle")(function* (input: unknown) {
  const request = yield* Schema.decodeUnknownEffect(RequestMessage)(input);
  if (request.type === "examples") {
    const places = new Map<string, PlannerPlace>();
    for (const name of new Set(examples.flat())) {
      const place = localPlace(name, stops);
      if (place) places.set(name, place);
    }
    send({ type: "examples", places });
    return;
  }
  if (request.type === "suggest") {
    lookup?.abort();
    const { id, text } = request;
    if (!text) {
      previous = [];
      return;
    }
    lookup = new AbortController();
    const { signal } = lookup;
    const publish = (matches: readonly PlannerPlace[], pending: boolean) => {
      if (!signal.aborted) send({ type: "suggestions", id, matches, pending });
    };
    const matches = yield* Effect.promise(() =>
      searchPlaces(text, stops, signal, {
        previous,
        remoteDelayMs: 130,
        onLocal: (matches) => publish(matches, true),
      }).catch(() => []),
    );
    if (!signal.aborted) previous = matches;
    publish(matches, false);
    return;
  }
  if (!layer) return send({ type: "failure", id: request.id });
  if (checking) yield* Fiber.interrupt(checking);
  const planner = yield* JourneyPlanner.pipe(Effect.provide(layer));
  const journeys = yield* planner.plan(request.query);
  send({ type: "results", id: request.id, journeys });
  // Never delay the original response or run a second search for a
  // successful trip. A newer plan interrupts these optional checks.
  if (!journeys.length) {
    checking = Effect.runFork(
      planner.nearby(request.query).pipe(
        Effect.catchDefect(() => Effect.succeed([])),
        Effect.map((choices) => send({ type: "nearby", id: request.id, choices })),
      ),
    );
  }
});

// Accept pin coordinates, landmark searches and geocoding even while the
// transit data downloads. New messages can interrupt a pending geocoder.
self.onmessage = (event: MessageEvent<unknown>) => {
  void Effect.runPromise(handle(event.data)).catch(() => {
    send({
      type: "failure",
      id: Schema.decodeUnknownOption(RequestMessage)(event.data).pipe((result) =>
        result._tag === "Some" && result.value.type === "plan" ? result.value.id : undefined,
      ),
    });
  });
};

void Effect.runPromise(start()).catch(() => send({ type: "failure" }));
