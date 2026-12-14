import { Effect, Schema } from "effect";

import { skytrain } from "./airport.js";
import { BusNetwork } from "./bus-data.js";
import { buildNetwork } from "./network.js";
import { railLines } from "./rail.js";

// The worker and the offline journey corpus consume the same projection.
export const passengerNetwork = Effect.fn("Planner.passengerNetwork")(function* (raw: unknown) {
  const bus = yield* Schema.decodeUnknownEffect(BusNetwork)(raw);
  return yield* buildNetwork(bus, [...railLines, skytrain]);
});
