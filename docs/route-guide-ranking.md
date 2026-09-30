# Route-guide ranking levers

The passenger guide scores every strategy with one generalized cost, measured
in metres of bus riding (`src/route-guide/guide-policy.ts`):

```
cost = bus metres
     + transfers × transferPenaltyMeters
     + straight-line walk metres × walkWeight
     + access metres (chosen place → nearby stop) × accessWalkWeight
     + fallback direction labels × directionFallbackPenaltyMeters
     + variant (letter-suffix) lines × variantLinePenaltyMeters
     + weak-interchange score × transferHubPenaltyMetersPerUnit
     + substitute-endpoint penalties (selectedStopNeighborPenaltyMeters)
```

Deployed defaults live in [`config/route-guide-policy.json`](../config/route-guide-policy.json)
and are decoded at startup (invalid values fail fast). A route-guide request may
override any lever within its schema bounds via `policy`, which is intended for
tuning and evaluation rather than passenger use.

| Lever                               | Default | Effect                                                                                      |
| ----------------------------------- | ------: | ------------------------------------------------------------------------------------------- |
| `transferPenaltyMeters`             |   3,000 | Extra riding a transfer is worth avoiding (≈ 10–12 minutes of Jakarta bus travel).          |
| `walkWeight`                        |       3 | Walking is ~3× slower than a bus; a 100 m walk costs like 300 m of riding.                  |
| `accessWalkWeight`                  |       3 | Same, for the gap between the chosen place and a nearby boarding or alighting stop.         |
| `directionFallbackPenaltyMeters`    |   1,500 | Prefer lines whose direction label is published over ones derived from the final stop.      |
| `variantLinePenaltyMeters`          |     200 | Mild preference for base lines (6) over variants (6V) at equal distance.                    |
| `transferHubPenaltyMetersPerUnit`   |      20 | Per missing route below 50 at the transfer place; favours strong interchanges.              |
| `unknownRideMetersPerStop`          |     600 | Riding estimate when a leg's stop coordinates are incomplete.                               |
| `maximumCostRatio`                  |     1.6 | Drop strategies costing more than best × ratio + slack.                                     |
| `maximumCostSlackMeters`            |   3,000 | Absolute slack so short trips keep near-equal options.                                      |
| `fewestTransfersMaximumCostRatio`   |     2.5 | Keep the fewest-transfer strategy if within this looser ratio, even when otherwise dropped. |
| `maximumTransferWalks`              |       2 | Straight-line walks allowed between rides (endpoint connectors excluded).                   |
| `selectedStopNeighborRadiusMeters`  |     500 | A chosen stop also considers stops within this radius (0 disables).                         |
| `selectedStopNeighborMaximum`       |       4 | At most this many neighbouring stops.                                                       |
| `selectedStopNeighborPenaltyMeters` |   1,500 | Fixed cost for using a neighbour instead of the chosen stop, so the choice is respected.    |
| `candidateDistanceQuantumMeters`    |      25 | Access distances rounded to this for ranking and caching; passengers see exact ones.        |
| `deepenWhileCheaperPossible`        |    true | Search one more transfer while a deeper strategy could still beat the best cost found.      |
| `maximumExtraTransferDepth`         |       1 | At most this many depths past the first that found a route (latency guard; 0 = none).       |
| `searchStateBudget`                 |  20,000 | Search states held pending per transfer depth (memory guard).                               |
| `searchWorkRatio`                   |     1.5 | States generated per pending-state budget before stopping early (work guard; 1 = no trade). |

## Line-category levers

These read the route catalog built by `npm run build:route-catalog` (see
[`docs/data/route-catalog.md`](data/route-catalog.md)). The server loads its
compact projection, `public/artifacts/route-catalog/*.guide.json`, and applies
it only when its network hash matches the loaded network; otherwise these
levers are inert and a warning is logged. Lines missing from the catalog are
allowed without penalty.

| Lever                           | Default                                     | Effect                                                                                                   |
| ------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `includedLineClasses`           | all nine                                    | Only these classes may be ridden. BRT only: `["brt-trunk", "brt-branch"]`.                               |
| `lineClassPenaltyMeters`        | premium 6,000; tourist 8,000; shuttle 1,500 | Per-ride cost by class; unspecified classes cost 0.                                                      |
| `limitedServicePenaltyMeters`   | 4,000                                       | Per ride on a line with limited days or hours. The guide has no clock, so it cannot know if it runs now. |
| `excludeLinesWithRoadsideStops` | false                                       | Skip lines that call at any roadside (non-halte) stop. Unclassified stops do not count as roadside.      |
| `roadsideStopPolicy`            | `allow`                                     | `avoid` adds `roadsideStopPenaltyMeters` per roadside boarding or alighting; `exclude` forbids them.     |
| `roadsideStopPenaltyMeters`     | 1,000                                       | Used when `roadsideStopPolicy` is `avoid`.                                                               |

Classes: `brt-trunk` (numbered corridors), `brt-branch`, `urban-feeder`
(Angkutan Umum Integrasi), `feeder-minibus` (Mikrotrans), `commuter-regional`
(Transjabodetabek), `premium` (Royaltrans), `tourist` (Bus Wisata), `shuttle`,
and `residential` (Rusun).

Example request override for a BRT-only, halte-only guide:

```json
{
  "policy": {
    "includedLineClasses": ["brt-trunk", "brt-branch"],
    "roadsideStopPolicy": "exclude"
  }
}
```

## Search performance

Each passenger request runs at most two searches. The first searches up to one
transfer (or more if nothing is found). A deeper pass then runs only while an
extra transfer could still beat the best cost, and at most
`maximumExtraTransferDepth` levels past the first depth that found a route.

The deeper pass is exact, not a heuristic:

- It reports only paths with the new transfer count. The caller merges them
  with the alternatives it already holds and reselects. Selecting over that
  union gives the same list as selecting over one full deeper search.
- It prunes any partial path whose cost lower bound exceeds what could still be
  shown: `best × maximumCostRatio + maximumCostSlackMeters`, or, once four
  alternatives are held, the costliest of them. The lower bound is the cost so
  far, the transfers still required, and the straight-line distance to the
  nearest destination stop. It is admissible because ride distances are sums of
  stop-to-stop straight lines. Free transfer hops (same station, published
  transfers) are subtracted once per remaining transfer.
- Along one bus pattern the bound never decreases, so a ride scan stops at the
  first stop past the cut.

States are expanded cheapest-first, under two caps. At most `searchStateBudget`
states are pending; a full queue drops its least promising state for a better
one (recording any route that state had already completed) instead of refusing
the newcomer. After `searchStateBudget × searchWorkRatio` states have been
generated, no more are, and the queue drains so completed routes are still
recorded. Refusing newcomers (ratio 1) could discard a cheap partial route
while hopeless ones sat in the queue: Jln. Danau Sunter Utara → Ampera Garden
lost its best route (35,720 vs 38,002) that way. Ratio 1.5 recovers it for
about 7% more generated states.

## Result caching

A guide result is a pure function of the artifact versions, the effective
policy, and the resolved candidate places, distances and penalties.
`GuideResultCache` stores results under a SHA-256 of that input. A new artifact
or policy is a new key, so entries never need invalidating.

- **Memory tier:** an LRU of 512 entries per isolate. A hit costs about 0.3 ms.
- **Shared tier:** the Workers Cache API (`caches.default`), per data centre,
  kept for one day. It survives isolate recycling. Unreadable entries count as
  misses.
- **Concurrent identical requests** share one computation.
- **Near hits:** candidate distances are rounded to
  `candidateDistanceQuantumMeters` before ranking and keying, so nearby map pins
  with the same candidate stops share a result. The request's exact distances
  are written back into the response. Ranking can shift by at most
  `quantum / 2 × accessWalkWeight` per endpoint (about 37 m of riding at the
  defaults).

The evaluation (`npm run evaluate:route-guide`) replays every sampled trip a
second time and reports `cachedLatencyMs` alongside cold `latencyMs`.
