import { Effect } from "effect";
import type { Catalog } from "../../src/import/route-catalog/schema.js";

const counts = (values: ReadonlyArray<string>) => {
  const result = new Map<string, number>();
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
  return [...result]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([key, count]) => `| ${key} | ${count} |`)
    .join("\n");
};
const table = (title: string, values: ReadonlyArray<string>) =>
  `### ${title}\n\n| Category | Count |\n| --- | ---: |\n${counts(values)}\n`;
const time = (seconds: number | null) =>
  seconds === null
    ? "unknown"
    : `${Math.floor(seconds / 3600)
        .toString()
        .padStart(2, "0")}:${Math.floor((seconds % 3600) / 60)
        .toString()
        .padStart(2, "0")}`;
const unique = (values: ReadonlyArray<string>) => [...new Set(values)].sort().join("; ");

export const renderReport = Effect.fn("RouteCatalog.renderReport")(function* (catalog: Catalog) {
  const routes = Object.values(catalog.routes);
  const restricted = routes.filter((r) =>
    r.qualityFlags.some((f) =>
      [
        "limited-day-pattern",
        "limited-hours",
        "limited-pattern-hours",
        "short-trip-window",
        "premium-fare",
        "tourist-service",
        "expired-calendar",
        "trips-without-frequencies",
      ].includes(f),
    ),
  );
  return yield* Effect.succeed(`# TransJakarta route catalog

Assessed on ${catalog.assessedOn}. This is a reproducible characterization of the supplied GTFS snapshot, not confirmation of current operations. The catalog contains **${routes.length} routes and ${Object.keys(catalog.stops).length} stops**, keyed by compiled IDs.

Artifact: [${catalog.catalogVersion}.json](../../public/artifacts/route-catalog/${catalog.catalogVersion}.json).
Network: \`${catalog.network.artifact}\`, schema ${catalog.network.schemaVersion}, generated ${catalog.network.generatedAt}.
Network SHA-256: \`${catalog.network.sha256}\`.
GTFS SHA-256: \`${catalog.source.sha256}\`.
Reviewed enrichment SHA-256: \`${catalog.source.enrichmentsSha256}\`.

## Reproduce and consume

\`npm run build:route-catalog -- --input /path/to/transjakarta.zip\`

Without arguments the input is \`var/transit/source/transjakarta.zip\`. Use \`--network\`, \`--enrichments\`, \`--output\`, and \`--report\` to change paths. The build does not fetch external data, read the current clock, or mutate the network artifact. The assessment date and catalog version are committed inputs. Repeating with identical inputs yields identical bytes. Node 24 and the repository dependencies are sufficient; the script uses the installed Jiti runner. Run focused tests with \`npx vitest run --config scripts/route-catalog/vitest.config.ts --configLoader native\`; this config puts the test cache in the system temporary directory, which supports a read-only shared node_modules.

The compiler Schema-decodes CSV rows, JSON inputs, and its output, and checks route/trip/stop coverage, route identity, service joins and ordered stop sequences against the network. It fails on an unrecognized service class. The loader additionally checks the expected network filename, hash, generatedAt, exact route coverage, provenance references and stop-summary consistency. Supply \`CatalogSource\` with an explicit layer, then provide it to \`catalogLayer(expectedNetwork)\`; \`RouteCatalog.get()\` returns the decoded catalog. Browser/runtime consumers need only schema.ts, loader.ts and errors.ts; the Node compiler is separate. No route-guide integration is included.

All route fields inherit evidence from their corresponding required \`provenance\` group. The route ID inherits identity provenance. All stop identity/coordinate fields inherit \`stop-fields\`; kind/enclosure/confidence inherit the classification rule and any sample evidence. Each evidence entry gives source columns or a derivation, confidence, and (for external evidence) URL plus retrieval date. Top-level hashes/version/coverage are build metadata derived from the input bytes and decoded records. Audit fields cite the table in their names; stopStructureCounts is the full stop-prefix/type/parent/platform contingency table. High confidence means faithful feed extraction, not live operational verification. Medium means a documented inference. Low means unresolved.

## Passenger taxonomy

| Raw route_desc | Passenger class | Assignment |
| --- | --- | --- |
| BRT | brt-trunk | Numeric-only route short name (1–14 in this snapshot) |
| BRT | brt-branch | Other BRT route names, including cross-corridor and event services |
| Angkutan Umum Integrasi | urban-feeder | Direct class mapping; may use both roadside and BRT stops |
| Mikrotrans | feeder-minibus | Direct class mapping |
| Transjabodetabek | commuter-regional | Direct class mapping; fare checked separately |
| Royaltrans | premium | Direct class mapping; price retained separately |
| Bus Wisata | tourist | Direct class mapping |
| Shuttle | shuttle | Direct class mapping; missing fare is unknown |
| Rusun | residential | Direct class mapping |

The [operator's service descriptions](https://transjakarta.co.id/services) support the BRT, feeder, Mikrotrans, premium and tourist distinctions (retrieved 2026-09-27). Trunk/branch is this catalog's naming taxonomy. Every route's raw class and assignment remain in the artifact.

Corridor family is the numeric prefix for numeric-leading names, e.g. 1A → 1; L13E → 13 is a specific naming exception. JAK/B/D/S/T codes do not become BRT corridor numbers. A family is a browsing group, not proof of shared infrastructure or fares. The [official route list](https://www.transjakarta.co.id/rute) explicitly identifies L13E as express (retrieved 2026-09-27). Other variant meanings remain null: suffix A/B/C/E does not consistently mean express, feeder or loop. Loop is computed from patterns, never inferred from a suffix.

## Counts

${table(
  "Raw service classes",
  routes.map((r) => r.service.rawClass),
)}
${table(
  "Passenger classes",
  routes.map((r) => r.service.passengerClass),
)}
${table(
  "Fare amounts (IDR)",
  routes.map((r) => (r.fare.amount === null ? "unknown" : String(r.fare.amount))),
)}
${table(
  "Nominal route weekday unions",
  routes.map((r) => r.operating.dayPattern),
)}
${table(
  "Individual calendar patterns (route-service pairs)",
  routes.flatMap((r) =>
    r.operating.calendars.map(
      (c) => (c.days.join(",") || "exceptions-only") + (c.expired ? " [expired]" : ""),
    ),
  ),
)}
${table(
  "Stop-infrastructure route position",
  routes.map((r) => r.infrastructure.networkPosition),
)}
${table(
  "Per-stop classification (all feed records, including unused stops)",
  Object.values(catalog.stops).map((s) => s.kind),
)}
${table(
  "Pattern topology per route",
  routes.map((r) => r.topology.form),
)}
${table(
  "Data-quality flags (overlapping)",
  routes.flatMap((r) => r.qualityFlags),
)}
## Infrastructure evidence and limits

- H-prefixed type-1 stations with at least one G child with a platform code are inferred BRT halte.
- G-prefixed type-0 children of those stations are platforms. Two G records lack a platform code; parent/sibling structure is retained as evidence where available.
- B-prefixed type-0 records without a parent or platform code are inferred roadside/non-enclosed stops. This category can include terminal bays and sheltered roadside stops.
- B-prefixed type-1 stations, P-prefixed bays, H stations without coded G children and TEMP records remain unknown. A parent relation alone does not prove a fare-gated BRT platform.

The actual structure audit is:

| Prefix / metadata | Records |
| --- | ---: |
${Object.entries(catalog.audit.stopStructureCounts)
  .sort(([a], [b]) => a.localeCompare(b, "en"))
  .map(([key, count]) => `| ${key.replaceAll("|", " / ")} | ${count} |`)
  .join("\n")}

Route counts use unique stop IDs across **compiled patterns**, including repeated-direction platforms only once, and do not add unvisited parents. Shares divide by all route stops, including unknown. Entirely means every stop is inferred enclosed; partly means a known mixture with no unknown; outside means every stop is inferred roadside; any unknown yields indeterminate. These describe boarding infrastructure, not the proportion of road distance in segregated lanes. Stop-level levers should inspect the boarding/alighting stop and actual pattern, since a mixed route may still provide an entirely halte-to-halte ride.

Reviewed OSM samples, retrieved 2026-09-27, are committed in \`scripts/route-catalog/osm-reviewed.json\` with attribution to © OpenStreetMap contributors ([ODbL attribution/license](https://www.openstreetmap.org/copyright)):

- [Bundaran HI node 11564482124](https://api.openstreetmap.org/api/0.6/node/11564482124.json), v8, matches H00022P and its G platforms by name and vicinity. It is tagged bus_station, platform, Transjakarta and shelter=yes.
- [Plaza Indonesia node 5833636988](https://api.openstreetmap.org/api/0.6/node/5833636988.json), v7, matches B02863P; [Wisma Nusantara node 5833636989](https://api.openstreetmap.org/api/0.6/node/5833636989.json), v8, matches B05892P. Both are separate roadside locations near the median station, tagged bus_stop/platform and shelter=yes.

Thus OSM's platform/shelter tags do **not** distinguish fare-gated BRT from roadside boarding. These three samples support the convention locally; they do not verify all 8,243 stop structures. Unknowns are deliberately preserved, including a null enclosedBrt value rather than a false claim of non-enclosure. Overpass endpoints failed/timed out; the primary OSM map API supplied the reviewed samples.

## Fares, calendars and frequency semantics

Fares come from route-specific fare_rules joined to fare_attributes, retaining product IDs, zone constraints, payment method, transfer count and duration. Zero means free only when explicitly recorded. Premium is an intentional policy threshold of >Rp3,500; it is separate from service class. The six products use five prices. Missing rules remain null. The Rp25,000 product exists but is not assigned to any route in this snapshot.

| Feed fare product | Amount IDR | Routes assigned |
| --- | ---: | ---: |
${catalog.audit.fareProducts.map((p) => `| ${p.fareId} | ${p.amount} | ${p.assignedRouteCount} |`).join("\n")}

The [GTFS reference](https://gtfs.org/documentation/schedule/reference/#fare_attributestxt) defines blank transfers as unlimited and transfer_duration as the validity constraint (retrieved 2026-09-27). All supplied products have a 10,800-second duration; FP2 explicitly permits one transfer. This records feed semantics, not a promise of free cross-mode transfers, current discount tariffs, or fare eligibility. The feed does not capture temporary promotions or every real-world ticket restriction.

Calendars are decoded as seven numeric weekday flags plus real dates. Calendar exceptions are retained by service. Expired describes the weekly calendar; an added date does not revive its weekly mask. Exception-only services are expired when they have no future added dates. There are ${catalog.audit.calendarDateRows} calendar_dates rows, so public-holiday substitutions cannot be inferred from service IDs such as HK/HL. All dates are service dates in agency timezone Asia/Jakarta. Unused calendar IDs: ${catalog.audit.unusedCalendarIds.join(", ") || "none"}. Expired feed calendar IDs: ${catalog.audit.expiredCalendarIds.join(", ") || "none"}. **Neither expired calendar is referenced by any route in this snapshot.** The assessment uses a fixed date, not the build clock. NominalDays unions all masks, while unexpiredDays removes expired services; neither is a date-specific timetable.

Frequency first/last times refer to departures at the trip origin; end_time is exclusive, and downstream arrivals can be later. Hours ≥24 are preserved as service-day seconds. Full per-trip/service intervals are retained, including gaps. Min headway is the smallest recorded interval. Typical headway is the duration-weighted median across frequency rows; overlapping directions/patterns are not merged into a claimed route-level arrival frequency. It must not be displayed as a guaranteed wait. A route is very short when the union of its frequency windows totals ≤2 hours; hasShortTripWindow catches ≤2-hour trip envelopes even when another pattern runs longer. Limited hours means <17 hours of route-union coverage or a gap; this is a disclosure threshold, not a statement that other services are 24-hour.

The limited-pattern-hours flag also identifies routes with any trip envelope shorter than 17 hours, even where another pattern widens the route union.

Trips lacking frequency rows remain in scheduledOnlyTripIds; the catalog does not invent frequency hours for them. Route-level first/last times and weekday unions can combine mutually exclusive services: later integration must filter **service/date and trip window together**, then handle exceptions. Expired trips cannot be revived by another service's weekday mask.

## Restricted services — exhaustive route list

${restricted.length} routes have at least one limited-day calendar, limited route hours, short trip window, premium fare, tourist class, expired calendar, or trip without frequency coverage. Times below list distinct source frequency windows (all services); daily here means the nominal weekday union. Individual service masks/expiry are also shown. These are feed claims, not current schedule guarantees. A dash indicates missing frequency data. Full trip associations and headways are in the artifact.

| Route | Name | Class | Fare IDR | Calendars | Frequency windows | Restrictions |
| --- | --- | --- | ---: | --- | --- | --- |
${restricted.map((r) => `| ${r.identity.shortName} | ${r.identity.longName} | ${r.service.passengerClass} | ${r.fare.amount ?? "unknown"} | ${r.operating.calendars.map((c) => `${c.serviceId}: ${c.days.map((d) => d.slice(0, 3)).join(",")}${c.expired ? " EXPIRED" : ""}`).join("; ")} | ${unique(r.operating.windows.map((w) => `${time(w.startSeconds)}–${time(w.endSeconds)}`)) || "—"} | ${r.qualityFlags.filter((f) => ["limited-day-pattern", "limited-hours", "limited-pattern-hours", "short-trip-window", "premium-fare", "tourist-service", "expired-calendar", "trips-without-frequencies"].includes(f)).join(", ")} |`).join("\n")}

Routes without a fare rule: **${routes
    .filter((r) => r.fare.status === "missing")
    .map((r) => r.identity.shortName)
    .join(", ")}**. Do not label these free or non-premium by default.

## Topology and non-standard route_list

Pattern count comes from the compiled network, rather than equating trips with patterns. A pattern closes when its first and last stops are equal or have the same explicit station parent. A closed out-and-back journey remains a loop in this topology taxonomy; it does not prove one-way circular operation. Termini retain first/last stop IDs and names per pattern. Both-end headsigns containing “dan” are flagged. AdvertisedTermini retains route-name segments and is not an inferred stop ID or turnaround point.

Shape lengths sum ordered latitude/longitude segments on a sphere and are rounded to 0.01 km. Min/max span the route's distinct shapes. A closed out-and-back shape includes both legs: do not divide it by two or compare it to a one-direction length without checking its pattern. Missing shapes are explicitly flagged.

route_list.txt has ${catalog.audit.routeListRows} rows and contains route_id, trip_id, direction_id, stop_headsign, start_time and end_time. It is a presentation list, not a service calendar or fare source. ${catalog.audit.routeListUnknownTripIds.length} distinct listed trip IDs are absent from trips.txt; ${catalog.audit.routeListWindowMismatchTripIds.length} distinct trip IDs have no frequencies or disagree with their frequency envelope. The audit retains every such ID. It is therefore diagnostic, never authoritative over trips/calendars/frequencies. A route-list entry can describe stale or incomplete patterns.

## Suggested passenger-guide levers

| Lever | Suggested default | Reason |
| --- | --- | --- |
| Service classes | Enable trunk, branch, urban feeder, minibus, regional; tourist and premium opt-in; disclose residential/shuttle uncertainty | Ordinary journeys should not silently select a tour or premium product |
| BRT only preset | Allow brt-trunk + brt-branch, with a separate trunk-only switch | Branches are still classified BRT; numeric family alone is insufficient |
| Avoid premium fares | On; disclose unknown fares and require confirmation before claiming a price cap | Avoids a silent jump from Rp3,500 to Rp20,000–35,000 |
| Avoid roadside boarding | Optional; inspect boarding/alighting stop; strict mode excludes unknown as well | A mixed route can still serve an enclosed stop pair |
| Prefer halte throughout | Optional pattern-level filter or penalty based on roadside/unknown shares | Route-wide stop share is only a coarse prior |
| Per-class penalties | Start at zero for standard classes; configurable small comfort preference for minibus/roadside services | Travel time and transfers should dominate; no unsupported numerical penalty is calibrated here |
| Service eligibility | Evaluate requested local date/time against the exact trip service and frequency/schedule; expired services ineligible until refreshed | Route-level unions conceal mutually exclusive or stale patterns |
| Disclosure badges | Always show premium/unknown fare, tourist, limited days, short window, missing hours, expired source | Makes material restrictions visible before selection |
| Uncertain infrastructure | Retain and disclose; strict accessibility/halte filters reject unknown | Unknown is not evidence of safe or accessible boarding |

Residential and shuttle services need eligibility checks before becoming confidently recommendable. Do not equate halte/platform with wheelchair accessibility, free transfers, a staffed enclosure, or currently open entrances. No ranking code has been changed.

## Open questions and follow-up

1. Verify current route operation and event services; HJ/X are expired but unused, so they do not make any current route expired; the compiled snapshot's generation date does not establish current validity.
2. Obtain fare rules for the nine missing shuttle routes and validate transfer products against the operator's current ticket policy. No unsupported prices are filled in.
3. Survey the unknown H/B/P/T stop structures and verify the full B/G convention beyond the three OSM samples. BRT enclosure remains an inference; physical access can change.
4. Obtain a maintained suffix dictionary. Only the specifically labeled L13E express meaning is confirmed.
5. Confirm whether route_list discrepancies reflect stale UI data, special patterns or an undocumented schema. Preserve evidence instead of overriding standard tables.
6. Confirm service-calendar holiday exceptions and scheduled-only service windows. Frequency rows alone do not certify real-time availability or combined-route headways.
7. Obtain canonical passenger termini/turnaround points for out-and-back closed patterns; both-end headsign text does not identify the midpoint stop.
8. External observations were retrieved on 2026-09-27, after the network snapshot; they corroborate taxonomy/samples and do not update network topology or live schedules.
`);
});
