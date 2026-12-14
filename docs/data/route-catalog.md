# TransJakarta route catalog

Assessed on 2026-09-27. This is a reproducible characterization of the supplied GTFS snapshot, not confirmation of current operations. The catalog contains **256 routes and 8243 stops**, keyed by compiled IDs.

Artifact: [transjakarta-20260630-v2-catalog-v1.json](../../public/artifacts/route-catalog/transjakarta-20260630-v2-catalog-v1.json).
Network: `bus-transjakarta-20260630-v2.network.json`, schema 2, generated 2026-06-30T00:00:00.000Z.
Network SHA-256: `2a1c634db6791f68b611d1bb895f676a8612690b456aa97d550f51c12fa5801d`.
GTFS SHA-256: `d1450847ffe1211982b1e1fd734b0d0ad0e2df405d5ae472c6b315b404a0cc58`.
Reviewed enrichment SHA-256: `cc0417b98928b19edfaccfca18114027287b0e808079e8a2f94dbe4401364a42`.

## Reproduce and consume

`npm run build:route-catalog -- --input /path/to/transjakarta.zip`

Without arguments the input is `var/transit/source/transjakarta.zip`. Use `--network`, `--enrichments`, `--output`, and `--report` to change paths. The build does not fetch external data, read the current clock, or mutate the network artifact. The assessment date and catalog version are committed inputs. Repeating with identical inputs yields identical bytes. Node 24 and the repository dependencies are sufficient; the script uses the installed Jiti runner. Run focused tests with `npx vitest run --config scripts/route-catalog/vitest.config.ts --configLoader native`; this config puts the test cache in the system temporary directory, which supports a read-only shared node_modules.

The compiler Schema-decodes CSV rows, JSON inputs, and its output, and checks route/trip/stop coverage, route identity, service joins and ordered stop sequences against the network. It fails on an unrecognized service class. The loader additionally checks the expected network filename, hash, generatedAt, exact route coverage, provenance references and stop-summary consistency. Supply `CatalogSource` with an explicit layer, then provide it to `catalogLayer(expectedNetwork)`; `RouteCatalog.get()` returns the decoded catalog. Browser/runtime consumers need only schema.ts, loader.ts and errors.ts; the Node compiler is separate. No route-guide integration is included.

All route fields inherit evidence from their corresponding required `provenance` group. The route ID inherits identity provenance. All stop identity/coordinate fields inherit `stop-fields`; kind/enclosure/confidence inherit the classification rule and any sample evidence. Each evidence entry gives source columns or a derivation, confidence, and (for external evidence) URL plus retrieval date. Top-level hashes/version/coverage are build metadata derived from the input bytes and decoded records. Audit fields cite the table in their names; stopStructureCounts is the full stop-prefix/type/parent/platform contingency table. High confidence means faithful feed extraction, not live operational verification. Medium means a documented inference. Low means unresolved.

## Passenger taxonomy

| Raw route_desc          | Passenger class   | Assignment                                                         |
| ----------------------- | ----------------- | ------------------------------------------------------------------ |
| BRT                     | brt-trunk         | Numeric-only route short name (1–14 in this snapshot)              |
| BRT                     | brt-branch        | Other BRT route names, including cross-corridor and event services |
| Angkutan Umum Integrasi | urban-feeder      | Direct class mapping; may use both roadside and BRT stops          |
| Mikrotrans              | feeder-minibus    | Direct class mapping                                               |
| Transjabodetabek        | commuter-regional | Direct class mapping; fare checked separately                      |
| Royaltrans              | premium           | Direct class mapping; price retained separately                    |
| Bus Wisata              | tourist           | Direct class mapping                                               |
| Shuttle                 | shuttle           | Direct class mapping; missing fare is unknown                      |
| Rusun                   | residential       | Direct class mapping                                               |

The [operator's service descriptions](https://transjakarta.co.id/services) support the BRT, feeder, Mikrotrans, premium and tourist distinctions (retrieved 2026-09-27). Trunk/branch is this catalog's naming taxonomy. Every route's raw class and assignment remain in the artifact.

Corridor family is the numeric prefix for numeric-leading names, e.g. 1A → 1; L13E → 13 is a specific naming exception. JAK/B/D/S/T codes do not become BRT corridor numbers. A family is a browsing group, not proof of shared infrastructure or fares. The [official route list](https://www.transjakarta.co.id/rute) explicitly identifies L13E as express (retrieved 2026-09-27). Other variant meanings remain null: suffix A/B/C/E does not consistently mean express, feeder or loop. Loop is computed from patterns, never inferred from a suffix.

## Counts

### Raw service classes

| Category                | Count |
| ----------------------- | ----: |
| Angkutan Umum Integrasi |    65 |
| BRT                     |    35 |
| Bus Wisata              |     3 |
| Mikrotrans              |    99 |
| Royaltrans              |    10 |
| Rusun                   |    17 |
| Shuttle                 |     9 |
| Transjabodetabek        |    18 |

### Passenger classes

| Category          | Count |
| ----------------- | ----: |
| brt-branch        |    21 |
| brt-trunk         |    14 |
| commuter-regional |    18 |
| feeder-minibus    |    99 |
| premium           |    10 |
| residential       |    17 |
| shuttle           |     9 |
| tourist           |     3 |
| urban-feeder      |    65 |

### Fare amounts (IDR)

| Category | Count |
| -------- | ----: |
| 0        |   102 |
| 20000    |     9 |
| 3500     |   135 |
| 35000    |     1 |
| unknown  |     9 |

### Nominal route weekday unions

| Category                                 | Count |
| ---------------------------------------- | ----: |
| daily                                    |   239 |
| monday,tuesday,wednesday,thursday,friday |    13 |
| saturday,sunday                          |     2 |
| sunday                                   |     2 |

### Individual calendar patterns (route-service pairs)

| Category                                                 | Count |
| -------------------------------------------------------- | ----: |
| monday,tuesday,wednesday,thursday,friday                 |    34 |
| monday,tuesday,wednesday,thursday,friday,saturday,sunday |   237 |
| saturday,sunday                                          |     5 |
| sunday                                                   |    19 |

### Stop-infrastructure route position

| Category      | Count |
| ------------- | ----: |
| entirely      |    30 |
| indeterminate |    35 |
| outside       |   140 |
| partly        |    51 |

### Per-stop classification (all feed records, including unused stops)

| Category | Count |
| -------- | ----: |
| halte    |   260 |
| platform |   576 |
| roadside |  7344 |
| unknown  |    63 |

### Pattern topology per route

| Category | Count |
| -------- | ----: |
| linear   |    59 |
| loop     |    55 |
| mixed    |   142 |

### Data-quality flags (overlapping)

| Category                               | Count |
| -------------------------------------- | ----: |
| closed-pattern-not-directional-termini |   197 |
| current-service-not-verified           |   256 |
| headsign-names-both-ends               |   189 |
| limited-day-pattern                    |    55 |
| limited-hours                          |    28 |
| limited-pattern-hours                  |    58 |
| missing-fare-rule                      |     9 |
| premium-fare                           |    10 |
| route-list-window-mismatch             |    39 |
| short-trip-window                      |    31 |
| tourist-service                        |     3 |
| unknown-stop-infrastructure            |    35 |

## Infrastructure evidence and limits

- H-prefixed type-1 stations with at least one G child with a platform code are inferred BRT halte.
- G-prefixed type-0 children of those stations are platforms. Two G records lack a platform code; parent/sibling structure is retained as evidence where available.
- B-prefixed type-0 records without a parent or platform code are inferred roadside/non-enclosed stops. This category can include terminal bays and sheltered roadside stops.
- B-prefixed type-1 stations, P-prefixed bays, H stations without coded G children and TEMP records remain unknown. A parent relation alone does not prove a fare-gated BRT platform.

The actual structure audit is:

| Prefix / metadata                              | Records |
| ---------------------------------------------- | ------: |
| B / type=0 / parent=false / platformCode=false |    7344 |
| B / type=1 / parent=false / platformCode=false |       5 |
| G / type=0 / parent=true / platformCode=false  |       2 |
| G / type=0 / parent=true / platformCode=true   |     589 |
| H / type=1 / parent=false / platformCode=false |     286 |
| P / type=0 / parent=true / platformCode=false  |      16 |
| T / type=0 / parent=false / platformCode=false |       1 |

Route counts use unique stop IDs across **compiled patterns**, including repeated-direction platforms only once, and do not add unvisited parents. Shares divide by all route stops, including unknown. Entirely means every stop is inferred enclosed; partly means a known mixture with no unknown; outside means every stop is inferred roadside; any unknown yields indeterminate. These describe boarding infrastructure, not the proportion of road distance in segregated lanes. Stop-level levers should inspect the boarding/alighting stop and actual pattern, since a mixed route may still provide an entirely halte-to-halte ride.

Reviewed OSM samples, retrieved 2026-09-27, are committed in `scripts/route-catalog/osm-reviewed.json` with attribution to © OpenStreetMap contributors ([ODbL attribution/license](https://www.openstreetmap.org/copyright)):

- [Bundaran HI node 11564482124](https://api.openstreetmap.org/api/0.6/node/11564482124.json), v8, matches H00022P and its G platforms by name and vicinity. It is tagged bus_station, platform, Transjakarta and shelter=yes.
- [Plaza Indonesia node 5833636988](https://api.openstreetmap.org/api/0.6/node/5833636988.json), v7, matches B02863P; [Wisma Nusantara node 5833636989](https://api.openstreetmap.org/api/0.6/node/5833636989.json), v8, matches B05892P. Both are separate roadside locations near the median station, tagged bus_stop/platform and shelter=yes.

Thus OSM's platform/shelter tags do **not** distinguish fare-gated BRT from roadside boarding. These three samples support the convention locally; they do not verify all 8,243 stop structures. Unknowns are deliberately preserved, including a null enclosedBrt value rather than a false claim of non-enclosure. Overpass endpoints failed/timed out; the primary OSM map API supplied the reviewed samples.

## Fares, calendars and frequency semantics

Fares come from route-specific fare_rules joined to fare_attributes, retaining product IDs, zone constraints, payment method, transfer count and duration. Zero means free only when explicitly recorded. Premium is an intentional policy threshold of >Rp3,500; it is separate from service class. The six products use five prices. Missing rules remain null. The Rp25,000 product exists but is not assigned to any route in this snapshot.

| Feed fare product | Amount IDR | Routes assigned |
| ----------------- | ---------: | --------------: |
| FP                |       3500 |             121 |
| FP2               |       3500 |              14 |
| GR                |          0 |             102 |
| PP                |      20000 |               9 |
| PP2               |      25000 |               0 |
| PP3               |      35000 |               1 |

The [GTFS reference](https://gtfs.org/documentation/schedule/reference/#fare_attributestxt) defines blank transfers as unlimited and transfer_duration as the validity constraint (retrieved 2026-09-27). All supplied products have a 10,800-second duration; FP2 explicitly permits one transfer. This records feed semantics, not a promise of free cross-mode transfers, current discount tariffs, or fare eligibility. The feed does not capture temporary promotions or every real-world ticket restriction.

Calendars are decoded as seven numeric weekday flags plus real dates. Calendar exceptions are retained by service. Expired describes the weekly calendar; an added date does not revive its weekly mask. Exception-only services are expired when they have no future added dates. There are 0 calendar_dates rows, so public-holiday substitutions cannot be inferred from service IDs such as HK/HL. All dates are service dates in agency timezone Asia/Jakarta. Unused calendar IDs: HJ, HR, X. Expired feed calendar IDs: HJ, X. **Neither expired calendar is referenced by any route in this snapshot.** The assessment uses a fixed date, not the build clock. NominalDays unions all masks, while unexpiredDays removes expired services; neither is a date-specific timetable.

Frequency first/last times refer to departures at the trip origin; end_time is exclusive, and downstream arrivals can be later. Hours ≥24 are preserved as service-day seconds. Full per-trip/service intervals are retained, including gaps. Min headway is the smallest recorded interval. Typical headway is the duration-weighted median across frequency rows; overlapping directions/patterns are not merged into a claimed route-level arrival frequency. It must not be displayed as a guaranteed wait. A route is very short when the union of its frequency windows totals ≤2 hours; hasShortTripWindow catches ≤2-hour trip envelopes even when another pattern runs longer. Limited hours means <17 hours of route-union coverage or a gap; this is a disclosure threshold, not a statement that other services are 24-hour.

The limited-pattern-hours flag also identifies routes with any trip envelope shorter than 17 hours, even where another pattern widens the route union.

Trips lacking frequency rows remain in scheduledOnlyTripIds; the catalog does not invent frequency hours for them. Route-level first/last times and weekday unions can combine mutually exclusive services: later integration must filter **service/date and trip window together**, then handle exceptions. Expired trips cannot be revived by another service's weekday mask.

## Restricted services — exhaustive route list

89 routes have at least one limited-day calendar, limited route hours, short trip window, premium fare, tourist class, expired calendar, or trip without frequency coverage. Times below list distinct source frequency windows (all services); daily here means the nominal weekday union. Individual service masks/expiry are also shown. These are feed claims, not current schedule guarantees. A dash indicates missing frequency data. Full trip associations and headways are in the artifact.

| Route   | Name                                         | Class             | Fare IDR | Calendars                                                         | Frequency windows                                                                                                                                                                    | Restrictions                                                                               |
| ------- | -------------------------------------------- | ----------------- | -------: | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 1       | Blok M - Kota                                | brt-trunk         |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 00:00–23:59; 05:00–10:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours                                                 |
| 10D     | Kampung Rambutan - Tanjung Priok             | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–10:00; 15:00–21:00                                                                                                                                                             | limited-hours, limited-pattern-hours                                                       |
| 10H     | Tanjung Priok - Bundaran Senayan             | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–07:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 11Q     | Kampung Melayu - Pulo Gebang via BKT         | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 11W     | St. Klender - Pulo Gadung via JIEP           | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 13      | Ciledug - Tegal Mampang                      | brt-trunk         |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 00:00–23:59; 07:00–09:00; 08:00–11:00; 16:00–17:00                                                                                                                                   | limited-pattern-hours, short-trip-window                                                   |
| 13E     | Puri Beta - Flyover Kuningan                 | brt-branch        |     3500 | HL: sat,sun                                                       | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 1A      | Pantai Maju - Balai Kota                     | urban-feeder      |     3500 | HL: sat,sun; SH: mon,tue,wed,thu,fri,sat,sun                      | 05:00–22:00; 06:00–07:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| 1B      | Stasiun Palmerah - Transport Hub Dukuh Atas  | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 1F      | Stasiun Palmerah - Bundaran Senayan          | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 1K      | Cibubur Junction - Blok M                    | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 05:45–06:15; 06:15–06:50; 06:50–07:40; 07:40–08:05; 08:05–08:15; 08:15–08:20; 08:20–09:20; 16:15–17:00; 17:00–18:00; 18:00–18:15; 18:15–18:20; 18:20–18:30; 18:30–19:45; 19:45–20:15 | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| 1Q      | Rempoa - Blok M                              | urban-feeder      |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 1T      | Cibubur - Balai Kota                         | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 05:40–06:10; 06:10–07:00; 07:00–07:35; 07:35–08:05; 08:05–08:10; 08:10–09:10; 16:15–17:45; 17:45–19:30; 19:30–20:20                                                                  | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| 1W      | Blok M - Ancol                               | urban-feeder      |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 2       | Pulo Gadung - Monumen Nasional               | brt-trunk         |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 00:00–23:59; 05:00–06:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 2A      | Pulo Gadung - Rawa Buaya via Balai Kota      | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:30; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 2B      | Harapan Indah - Pulo Gadung                  | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–22:00; 05:30–06:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 3       | Kalideres - Monumen Nasional via Veteran     | brt-trunk         |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 00:00–23:59; 05:00–06:00; 05:00–22:00                                                                                                                                                | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| 3D      | Taman Kota - Penjaringan via Tubagus Angke   | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 3F      | Kalideres - Senayan Bank Jakarta             | brt-branch        |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 3H      | Damai - Kota                                 | brt-branch        |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| 4       | Pulo Gadung - Galunggung                     | brt-trunk         |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 00:00–23:59                                                                                                                                                                          | limited-day-pattern                                                                        |
| 4B      | Stasiun Manggarai - UI                       | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 4C      | JIEP - Bundaran Senayan                      | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 4K      | Pulo Gadung - Kejaksaan Agung                | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 5       | Kampung Melayu - Ancol                       | brt-trunk         |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 00:00–23:59                                                                                                                                                                          | limited-day-pattern                                                                        |
| 5C      | Cililitan - Juanda                           | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 6D      | Stasiun Tebet - Bundaran Senayan             | urban-feeder      |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 6M      | Stasiun Manggarai - Blok M                   | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 6N      | Ragunan - Blok M via Kemang                  | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–10:00; 05:00–22:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours                                                 |
| 6P      | Cibubur - Kuningan                           | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 06:00–07:00; 07:00–08:20; 08:20–09:00; 16:40–17:20; 17:20–19:40; 19:40–20:30                                                                                                         | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| 6T      | Pasar Minggu - Velbak                        | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–05:30; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 6V      | Ragunan - Senayan Bank Jakarta               | brt-branch        |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 7       | Kampung Rambutan - Kampung Melayu            | brt-trunk         |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 00:00–23:59                                                                                                                                                                          | limited-day-pattern                                                                        |
| 7A      | Kampung Rambutan - Lebak Bulus               | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 7B      | Kampung Rambutan - Blok M                    | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| 7F      | Kampung Rambutan - Juanda via Cempaka Putih  | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–09:30; 07:00–08:30; 14:00–20:30                                                                                                                                   | limited-hours, limited-pattern-hours, short-trip-window                                    |
| 7P      | Pondok Kelapa - Cawang Cililitan             | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 7Q      | Blok M - Cawang Cililitan                    | urban-feeder      |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| 7R      | Cibubur - Pluit                              | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri                                           | 05:00–06:00                                                                                                                                                                          | limited-day-pattern, limited-hours, limited-pattern-hours, short-trip-window               |
| 7T      | Cibubur - Tanjung Priok                      | urban-feeder      |     3500 | HM: sun                                                           | 05:00–06:00                                                                                                                                                                          | limited-day-pattern, limited-hours, limited-pattern-hours, short-trip-window               |
| 7U      | Cibubur - Ancol                              | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri                                           | 05:00–06:00                                                                                                                                                                          | limited-day-pattern, limited-hours, limited-pattern-hours, short-trip-window               |
| 8       | Lebak Bulus - Pasar Baru                     | brt-trunk         |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 00:00–23:59                                                                                                                                                                          | limited-day-pattern                                                                        |
| 8A      | Jelambar - Juanda                            | brt-branch        |     3500 | HM: sun                                                           | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 8C      | Kebayoran - Tanah Abang                      | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 8E      | Bintaro - Blok M                             | urban-feeder      |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 9       | Pinang Ranti - Pluit                         | brt-trunk         |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 00:00–23:59; 05:00–22:00                                                                                                                                                             | limited-day-pattern                                                                        |
| 9C      | Pinang Ranti - Bundaran Senayan              | brt-branch        |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 9D      | Pasar Minggu - Tanah Abang                   | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; HM: sun; SH: mon,tue,wed,thu,fri,sat,sun | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| 9E      | Kebayoran Lama - Jelambar                    | urban-feeder      |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| 9N      | Pinang Ranti - Simpang Cawang                | brt-branch        |     3500 | HL: sat,sun                                                       | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| ASG1    | Shelter PIK 2 - PIK Avenue via NICE          | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–21:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| ASG2    | PIK 2 Millennials - PIK Avenue via CBD PIK 2 | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 06:00–21:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| ASG3    | Tokyo Riverside Apt. - PIK Avenue via IDD    | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 06:00–21:20                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| ASG4    | PIK 2 - Juanda                               | shuttle           |  unknown | HK: mon,tue,wed,thu,fri; HL: sat,sun                              | 06:00–18:00; 07:30–19:30; 10:00–16:00; 13:00–19:00                                                                                                                                   | limited-day-pattern, limited-hours, limited-pattern-hours                                  |
| ASG5    | Wisata PIK2                                  | shuttle           |  unknown | HK: mon,tue,wed,thu,fri; HL: sat,sun                              | 06:45–07:47; 08:00–09:04; 08:20–09:22; 10:00–11:04; 11:30–12:30; 13:00–14:00; 15:00–16:00; 16:30–17:30; 17:00–18:05; 18:00–19:00; 18:40–19:45; 19:30–20:30                           | limited-day-pattern, limited-hours, limited-pattern-hours, short-trip-window               |
| ASG6    | Pasadena - Shelter PIK 2                     | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 06:00–22:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| B11     | Bekasi Barat - Cawang                        | commuter-regional |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–05:30; 05:00–22:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours, short-trip-window                              |
| B13     | Summarecon Bekasi - Blok M                   | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 06:00–07:00; 07:00–07:50; 07:50–08:20; 08:20–09:15; 16:00–17:00; 17:00–18:55; 18:55–20:05                                                                                            | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| B14     | Bekasi Barat - Kuningan                      | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 06:00–07:00; 07:00–08:05; 08:05–09:15; 16:00–17:00; 17:00–17:15; 17:15–18:40; 18:40–20:10                                                                                            | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| B41     | Vida Bekasi - Cawang Sentral via Jatiasih    | commuter-regional |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–07:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| BW1     | Sejarah Jakarta                              | tourist           |        0 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–22:00; 10:00–17:00                                                                                                                                                             | limited-pattern-hours, tourist-service                                                     |
| BW2     | Monas Explorer                               | tourist           |        0 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 10:00–17:00                                                                                                                                                                          | limited-hours, limited-pattern-hours, tourist-service                                      |
| BW4     | Pencakar Langit                              | tourist           |        0 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 10:00–17:00                                                                                                                                                                          | limited-hours, limited-pattern-hours, tourist-service                                      |
| D11     | Depok - Cawang Sentral via Cibubur           | commuter-regional |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| D21     | Universitas Indonesia - Lebak Bulus          | commuter-regional |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| D31     | Cinere - Kuningan                            | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 05:55–07:10; 07:10–08:25; 08:25–08:50; 08:50–09:10; 16:25–16:45; 16:45–18:35                                                                                                         | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| D32     | Cinere - Bundaran Senayan                    | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 06:15–07:00; 17:15–18:10                                                                                                                                                             | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare, short-trip-window |
| D41     | Sawangan - Lebak Bulus via Tol Desari        | commuter-regional |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00; 15:00–19:00                                                                                                                                                             | limited-day-pattern, limited-pattern-hours                                                 |
| JAK.20  | Cawang Sentral - Lubang Buaya                | feeder-minibus    |        0 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| JAK.43B | Tongtek - Tebet Eco Park (TEP) - Cililitan   | feeder-minibus    |        0 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–22:00; 06:00–10:00                                                                                                                                                             | limited-pattern-hours                                                                      |
| JAK.52  | Kalideres - Muara Angke                      | feeder-minibus    |        0 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–22:00; 22:00–23:59                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| JAK.93  | Jeruk Purut - Kebayoran Lama                 | feeder-minibus    |        0 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| L13E    | Puri Beta - Flyover Kuningan (Express)       | brt-branch        |     3500 | HK: mon,tue,wed,thu,fri                                           | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| P11     | Bogor - Blok M                               | commuter-regional |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| PRJ2    | Kampung Melayu - JIEXPO Kemayoran            | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 09:00–23:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| PRJ3    | Pulo Gadung - JIEXPO Kemayoran               | brt-branch        |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 09:00–23:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| S11     | BSD - Jelambar                               | commuter-regional |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| S12     | Term. BSD - Fatmawati                        | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 05:30–06:00; 06:00–07:10; 06:20–06:55; 07:10–07:50; 17:00–17:30; 17:30–19:10; 18:05–18:40; 19:10–19:50                                                                               | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| S14     | Summarecon Serpong - Lebak Bulus             | premium           |    35000 | HK: mon,tue,wed,thu,fri                                           | 06:00–06:30; 07:25–07:55; 08:15–09:00; 17:30–18:00; 19:05–19:35; 20:00–20:30                                                                                                         | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| S21     | Ciputat - CSW                                | commuter-regional |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–22:00                                                                                                                                                             | limited-pattern-hours, short-trip-window                                                   |
| S22     | Ciputat - Kampung Rambutan                   | commuter-regional |     3500 | HK: mon,tue,wed,thu,fri; SH: mon,tue,wed,thu,fri,sat,sun          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| S31     | Bintaro - Fatmawati                          | premium           |    20000 | HK: mon,tue,wed,thu,fri                                           | 06:00–06:15; 06:15–07:40; 06:50–07:10; 07:40–08:00; 17:05–17:20; 17:20–18:45; 17:55–18:55; 18:45–19:05                                                                               | limited-day-pattern, limited-hours, limited-pattern-hours, premium-fare                    |
| S61     | Alam Sutera - Blok M                         | commuter-regional |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |
| SAB     | Shuttle Ancol Barat                          | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 08:00–22:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| SAT     | Shuttle Ancol Timur                          | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 08:00–22:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| SOE     | Shuttle Bandara Soekarno-Hatta               | shuttle           |  unknown | SH: mon,tue,wed,thu,fri,sat,sun                                   | 07:00–19:00                                                                                                                                                                          | limited-hours, limited-pattern-hours                                                       |
| T11     | Poris Plawad - Petamburan                    | commuter-regional |     3500 | SH: mon,tue,wed,thu,fri,sat,sun                                   | 05:00–06:00; 05:00–09:00; 05:00–22:00                                                                                                                                                | limited-pattern-hours, short-trip-window                                                   |
| T31     | PIK 2 - Blok M                               | commuter-regional |     3500 | HM: sun; SH: mon,tue,wed,thu,fri,sat,sun                          | 05:00–22:00                                                                                                                                                                          | limited-day-pattern                                                                        |

Routes without a fare rule: **ASG1, ASG2, ASG3, ASG4, ASG5, ASG6, SAB, SAT, SOE**. Do not label these free or non-premium by default.

## Topology and non-standard route_list

Pattern count comes from the compiled network, rather than equating trips with patterns. A pattern closes when its first and last stops are equal or have the same explicit station parent. A closed out-and-back journey remains a loop in this topology taxonomy; it does not prove one-way circular operation. Termini retain first/last stop IDs and names per pattern. Both-end headsigns containing “dan” are flagged. AdvertisedTermini retains route-name segments and is not an inferred stop ID or turnaround point.

Shape lengths sum ordered latitude/longitude segments on a sphere and are rounded to 0.01 km. Min/max span the route's distinct shapes. A closed out-and-back shape includes both legs: do not divide it by two or compare it to a one-direction length without checking its pattern. Missing shapes are explicitly flagged.

route_list.txt has 486 rows and contains route_id, trip_id, direction_id, stop_headsign, start_time and end_time. It is a presentation list, not a service calendar or fare source. 0 distinct listed trip IDs are absent from trips.txt; 66 distinct trip IDs have no frequencies or disagree with their frequency envelope. The audit retains every such ID. It is therefore diagnostic, never authoritative over trips/calendars/frequencies. A route-list entry can describe stale or incomplete patterns.

## Suggested passenger-guide levers

| Lever                    | Suggested default                                                                                                                     | Reason                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Service classes          | Enable trunk, branch, urban feeder, minibus, regional; tourist and premium opt-in; disclose residential/shuttle uncertainty           | Ordinary journeys should not silently select a tour or premium product                         |
| BRT only preset          | Allow brt-trunk + brt-branch, with a separate trunk-only switch                                                                       | Branches are still classified BRT; numeric family alone is insufficient                        |
| Avoid premium fares      | On; disclose unknown fares and require confirmation before claiming a price cap                                                       | Avoids a silent jump from Rp3,500 to Rp20,000–35,000                                           |
| Avoid roadside boarding  | Optional; inspect boarding/alighting stop; strict mode excludes unknown as well                                                       | A mixed route can still serve an enclosed stop pair                                            |
| Prefer halte throughout  | Optional pattern-level filter or penalty based on roadside/unknown shares                                                             | Route-wide stop share is only a coarse prior                                                   |
| Per-class penalties      | Start at zero for standard classes; configurable small comfort preference for minibus/roadside services                               | Travel time and transfers should dominate; no unsupported numerical penalty is calibrated here |
| Service eligibility      | Evaluate requested local date/time against the exact trip service and frequency/schedule; expired services ineligible until refreshed | Route-level unions conceal mutually exclusive or stale patterns                                |
| Disclosure badges        | Always show premium/unknown fare, tourist, limited days, short window, missing hours, expired source                                  | Makes material restrictions visible before selection                                           |
| Uncertain infrastructure | Retain and disclose; strict accessibility/halte filters reject unknown                                                                | Unknown is not evidence of safe or accessible boarding                                         |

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
