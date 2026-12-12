# Routing and state audit — 2026-09-08

> Historical reference for the bus-only passenger interface. The current home
> page uses the [multimodal planner](planner.md).

This audit covers the passenger entry point, all six API routes, artifact runtime
composition, both routing engines, persisted offline search, and curation
publication. Existing uncommitted route-helper work was retained. This is a
code and local execution audit; it does not validate real-world transit service,
pedestrian access, or a production deployment.

## Request paths

| Entry                    | Method | Responsibility                                                          |
| ------------------------ | ------ | ----------------------------------------------------------------------- |
| `/`                      | GET    | `PlaceRouteHelper`, the current bus-only passenger interface            |
| `/api/places`            | GET    | Geographic and canonical transit-place search                           |
| `/api/nearby-transit`    | POST   | Resolve bounded transit candidates around a place or coordinate         |
| `/api/route-guide`       | POST   | Time-independent bus guidance, with explicit artifact versions          |
| `/api/artifact-versions` | GET    | Artifact compatibility, checksums, and coverage disclosure              |
| `/api/stops`             | GET    | Legacy stop search, optionally constrained by direct reachability       |
| `/api/*` (unmatched)     | ANY    | JSON 404 fallback                                                       |
| `/api/journeys`          | POST   | Legacy timetable routing with service date, line rules, and locked legs |

Known API paths return JSON 405 responses with an `Allow` header for unsupported
methods. HEAD uses GET semantics on read endpoints. Unknown API paths return
JSON 404 responses. TanStack's generated route tree remains the HTTP routing authority. The current
home page uses the topological bus guide, not the timetable planner. Both engine
contracts remain available; they answer different questions and must not silently
substitute for one another.

## Corrected findings

| Severity | Finding                                                                                                                                       | Correction and evidence                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | ID factories widened every brand name to `string`, allowing unrelated entity IDs to be interchangeable.                                       | Literal generic brands in all six ID factories; compile-time tests distinguish transit, place, and curation IDs.                                                                                                      |
| High     | Runtime singletons ignored subsequent manifest URLs, fetch implementations, and fixture policy. Failed initialization could remain stuck.     | Bounded scoped caches key the full configuration, share concurrent acquisition, retain successful contexts for ten minutes, and do not retain failures. Runtime tests exercise reuse, source isolation, and recovery. |
| High     | Helper composition independently provided the artifact layers twice.                                                                          | One shared layer graph. Production composition now asserts exactly five unique artifact reads.                                                                                                                        |
| High     | Offline JSON entries were cast into domain types; failed loads stayed cached.                                                                 | Every entry is schema-decoded, corrupt browser entries are evicted, failed loads can retry, and cache-storage failure still permits network loading.                                                                  |
| High     | Local results could be combined with a different server artifact version and relabeled as current.                                            | Merge only compatible artifact pairs, invalidate old selections while preserving text, and validate selected-place versions on both sides of the guide API.                                                           |
| High     | Cancelled searches and nearby requests could overwrite newer state if their adapter ignored cancellation.                                     | Successful completions check cancellation; nearby updates also require the exact selected object. Device-location and map initialization ignore superseded attempts.                                                  |
| High     | Timetable dominance discarded paths that had satisfied a required line; early route-sequence deduplication could retain a worse full journey. | State keys preserve requirement progress and preference cost; destination representatives use full journey score including egress. Regression fixtures cover both.                                                    |
| High     | Timetable routes ignored forbidden pickup/drop-off policies; locked loop legs used only the first stop occurrence.                            | Apply boarding policies and validate ordered occurrences together with scheduled/frequency times. Regression fixtures cover forbidden stops and a complete locked loop.                                               |
| High     | Replaying publication could append an audit row and report success without updating a draft.                                                  | Gate audit insertion on the preceding update and inspect that update's affected-row count. The SQLite integration test verifies conflict and a single publish audit entry.                                            |
| Medium   | Malformed numeric parameters, partial coordinate pairs, impossible dates, and JSON-like media types could pass the HTTP boundary.             | Shared strict parsing, calendar-date validation, exact media-type matching, and request-schema decoding before expensive service acquisition.                                                                         |
| Medium   | Topological search exhaustion could be presented as proof of no route.                                                                        | Exhaustion with no actionable result is a typed `GuideSearchExceeded` failure, mapped to service unavailability. Existing actionable results can still be returned within the budget.                                 |
| Medium   | Timetable mapping and locked-leg checks repeatedly scanned entire route, pattern, and trip arrays.                                            | Immutable lookup indexes; service-calendar activity is computed once per search.                                                                                                                                      |
| Medium   | Duplicate destination candidates depended on input order.                                                                                     | Retain the minimum egress cost for each stop.                                                                                                                                                                         |
| Medium   | Array access was unchecked across the project.                                                                                                | Enable `noUncheckedIndexedAccess` and handle empty result arrays explicitly.                                                                                                                                          |

The OSM place compiler now distinguishes encoded input records (ISO timestamps)
from decoded domain records (Effect DateTime values), eliminating its double casts.
Transit-place projection and discovery also construct the correct branded IDs.

## Remaining routing limitations

1. **Bounded search is approximate.** Timetable search still retains at most eight
   labels per bucket and caps expansion at 50,000. Its legacy negative result
   does not expose budget exhaustion. Locked prefix/suffix searches retain only
   a few candidates, which can miss a feasible combination under a global
   transfer bound. Neither engine guarantees a globally complete Pareto frontier.
2. **Station and walking semantics need a separate data contract.** The timetable
   engine can switch between sibling platforms without adding a walking leg,
   and direct-stop discovery does not fully account for the cost of walking to
   a boarding point or every downstream stop-time restriction. The bus guide
   discloses straight-line walking links; it does not prove that a road, river,
   fence, or fare boundary can be crossed.
3. **Timetable frequency estimates are not schedule guarantees.** Frequency
   windows use arithmetic departures even when GTFS `exactTimes` is false.
   Phone/driver-coordinated boarding remains allowed without a dedicated
   instruction. `FrequencyOnly` and `TopologyOnly` trips have no timed routing.
4. **Candidate distances are client-supplied.** The guide validates candidate IDs
   against its graph, but supplied distance and label metadata are not a proof
   of proximity. Authoritative candidate recomputation or a server-issued
   selection token would strengthen this boundary.
5. **Artifact refresh is bounded, not instantaneous.** A service context lasts up
   to ten minutes in an isolate. Each helper context checks network/place
   compatibility, but the timetable and helper contexts can refresh at different
   times. Deploy versioned immutable artifact sets together; do not overwrite
   content under an existing version. The offline index URL is still versioned
   in source and must be updated with an artifact release.
6. **Curation is not a live passenger-data publisher.** Its revision transaction
   does not automatically compile and activate the static passenger artifacts.
   A future publication pipeline must explicitly tie a curation revision to
   immutable snapshot, geometry, and place manifests.
7. **Dependency updates need their own qualification.** Many packages still use
   `latest` ranges, while Effect and Drizzle are beta versions. This work retains
   the lockfile rather than combining behavioral repairs with dependency upgrades.

## Verification and implementation references

Regression coverage lives in `src/routing/routing-regressions.test.ts`, the API
route tests, passenger state/offline tests, runtime integration tests, and the
real SQLite curation integration test. `src/routing/routing.benchmark.test.ts`
checks two identical runs of 100 queries against its existing ten-second budget.
The release qualification command also checks the production artifact corpus,
response sizes, and built asset budgets.

Cloudflare documents sequential transactional batches and ordered statement
results in [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).
SQLite documents the previous-statement semantics used by the audit guard in
[`changes()`](https://www.sqlite.org/lang_corefunc.html#changes).
The runtime review also used the current
[Workers best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/).

The local Vitest run also emits a Vite-server teardown timeout after the test
results complete; the test process exits successfully. Interactive browser
automation was unavailable in this environment. HTTP checks were made against
the production build using the local Cloudflare preview runtime.

Final validation: 256 normal tests passed, with the opt-in release qualification
run separately. Type checking, lint, formatting, and the production build passed.
Built-Worker HTTP checks verified all six method fallbacks, JSON API 404s, HEAD
semantics, malformed-input rejection, and a four-alternative Grogol–Semanggi guide.
The refreshed machine-readable release results are in
[`route-helper-release-qualification.json`](data/route-helper-release-qualification.json).

Local qualification timing before and after precomputing place-search text:

| Measurement             | Before    | After    |
| ----------------------- | --------- | -------- |
| Warm place query p95    | 191.65 ms | 15.81 ms |
| Warm place query p50    | 176.52 ms | 7.04 ms  |
| Cold helper composition | 5.92 s    | 6.10 s   |

These are local qualification runs, not production latency guarantees. All 91
place cases passed with the same 70 accepted top results; all 51 supported route
cases passed and the six known gaps stayed unchanged. The cold graph-build cost
is still material despite the warm-search improvement.
