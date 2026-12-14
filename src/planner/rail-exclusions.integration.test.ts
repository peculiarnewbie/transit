import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { itEffect } from "../testing/effect.js";
import { passengerNetwork } from "./passenger-network.js";
import { defaults, lineId } from "./model.js";
import { selectLines } from "./rail-filters.js";
import { trains } from "./rail-services.js";
import { search } from "./search.js";

const network = Effect.runSync(
  passengerNetwork(
    JSON.parse(
      readFileSync(new URL("../../public/artifacts/planner/bus.json", import.meta.url), "utf8"),
    ),
  ),
);
const station = (id: string) => {
  const stop = network.stops.find((item) => item.id === id);
  if (!stop) throw new Error("Missing station " + id);
  return stop;
};

describe("rail line filters on shared tracks", () => {
  for (const { lines, shared, branches } of [
    {
      lines: [trains.cibubur, trains.bekasi],
      shared: ["lrt:dukuh-atas-bank-syariah-indonesia", "lrt:cawang"],
      branches: ["lrt:harjamukti", "lrt:jatimulya"],
    },
    {
      lines: [trains.bogor, trains.nambo],
      shared: ["krl:jakarta-kota", "krl:citayam"],
      branches: ["krl:bogor", "krl:nambo"],
    },
  ] as const) {
    for (const [i, selected] of lines.entries()) {
      itEffect(
        "allows only " + selected.name + " on shared and branch stations",
        Effect.gen(function* () {
          const preferences = selectLines(
            { ...defaults, modes: [], walk: 300, changes: 0 },
            selected.mode,
            [selected],
          );
          const plan = (to: string) =>
            search(network, {
              origin: station(shared[0]),
              destination: station(to),
              preferences,
              deeper: true,
            });
          for (const to of [shared[1], branches[i]!]) {
            const trips = yield* plan(to);
            expect(trips.length).toBeGreaterThan(0);
            for (const trip of trips) expect(trip.rides.map(lineId)).toEqual([lineId(selected)]);
          }
          expect(yield* plan(branches[1 - i]!)).toHaveLength(0);
        }),
      );
    }
  }
});
