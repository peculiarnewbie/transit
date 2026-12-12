import { Effect, Schema } from "effect";

import { passengerNetwork } from "./passenger-network.js";
import { RequestMessage, type ResponseMessage } from "./model.js";
import { PlannerError } from "./network.js";
import { JourneyPlanner, plannerLayer } from "./search.js";

const send = (message: ResponseMessage) => self.postMessage(message);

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
  const layer = plannerLayer(network);
  const handle = Effect.fn("Planner.handle")(function* (input: unknown) {
    const request = yield* Schema.decodeUnknownEffect(RequestMessage)(input);
    const planner = yield* JourneyPlanner;
    const journeys = yield* planner.plan(request.query);
    send({ type: "results", id: request.id, journeys });
  });
  self.onmessage = (event: MessageEvent<unknown>) => {
    void Effect.runPromise(handle(event.data).pipe(Effect.provide(layer))).catch(() => {
      send({
        type: "failure",
        id: Schema.decodeUnknownOption(RequestMessage)(event.data).pipe((result) =>
          result._tag === "Some" ? result.value.id : undefined,
        ),
      });
    });
  };
  send({ type: "ready", stops: network.stops });
});

void Effect.runPromise(start()).catch(() => send({ type: "failure" }));
