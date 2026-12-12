# Jakarta passenger planner

The SolidStart home page loads a local transit network in a Web Worker.
Place suggestions combine a local stop and landmark index with optional
results from `/api/geocode`. The geocoder supplies coordinates only. It
cannot add transit services. A failed lookup still leaves stop search,
examples and map pins available after the network has loaded.

## Checking journeys

Run `npm run verify:trips` to exercise the production snapshot with an
unavailable geocoder. The named cases use the same local result ordering and
network as the home page. The route assertions below are regression targets.
The examples supply only the two place names, so changing a filter reruns
the ordinary planner.

| Trip                              | Expected choice                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| Lebak Bulus → Tomang Raya         | Direct 8 toward Pasar Baru on a variant serving Tomang Raya, plus MRT and 10H via Senayan |
| JIS → Blok M                      | 14A to Monumen Nasional, then 1 toward Blok M. Excluding 14A leaves 14 and 1P via Senen   |
| Dukuh Atas → Soekarno-Hatta       | Walk to BNI City, then Commuter Line Basoetta. A wider search also finds 1 and SH2        |
| Dukuh Atas ↔ Terminals 1, 2 and 3 | Separate Kalayang connection in each direction                                            |
| Blok M → Bundaran HI              | Direct MRT and direct corridor 1                                                          |
| Bogor ↔ Jakarta Kota              | KRL Bogor in the requested direction                                                      |
| Harjamukti → Jatimulya            | Change LRT Jabodebek branches at Cawang                                                   |
| Manggarai → Kelapa Gading         | LRT Jakarta in the reverse direction                                                      |

TransJakarta publishes its [routes](https://www.transjakarta.co.id/rute),
[14A interchange at Monas](https://transjakarta.co.id/news/halte-monas-kini-juga-layani-rute-14a-monas-jakarta-international-stadium)
and [SH2 stop list](https://transjakarta.co.id/berita/transjakarta-modifikasi-rute-sh2-blok-m-bandara-soekarno-hatta-perkuat-konektivitas-dan-kenyamanan-pelanggan).
The ordered boarding and alighting points for each bus come from the dated
GTFS snapshot. The [airport rail notes](data/airport-rail.md) describe the
train and terminal sources. These tests check routing logic against the data.
They cannot verify today's diversions, gates, accessible paths or cancellations.

### Corridor coverage

The verification command also runs the 51 supported cases from the bus guide
corpus. It looks for an accepted sequence of line numbers within each transfer
limit. The old API has a separate, stricter check for grouped line choices and
specific boarding and alighting names. For two descriptive fixture labels the
planner tests use the supplied Kalideres and Pluit stop names. For Ancol to
Blok M, the test verifies staying on 1W through Kejaksaan Agung to Blok M
Jalur 4. No fixture or routing rule is changed to force a particular journey.

## Search and ranking

- The network combines ordered directional patterns. A spatial grid connects
  nearby platforms once at startup. Each query considers every stop in range
  of each endpoint. The default is 1 km at either end. Walks between rides
  are capped at the smaller of 500 m and the user's limit. A single change
  can use only one such link. See the additional airport limit below.
- The engine scans each allowed pattern once per boarding round, up to four
  rides. It respects boarding and alighting restrictions and repeated stops
  on loops. A backwards pass estimates the remaining cost to prune journeys
  that cannot compete. Exclusions apply before both passes.
- Ranking combines estimated trip time with extra weight on walking, transfers,
  limited service and premium fares. Ranking penalties stay out of the
  displayed duration. Identical line sequences and trips over the same stops
  are grouped. The first choices favor a simpler trip or a distinctly different
  interchange when available.
- **Find more routes** increases the per-stop search width from four to sixteen
  distinct line sequences and widens the time budget. If a whole service family
  is missing, the worker separately checks enabled bus or rail modes. Subsequent
  pages show more distinct results from that expanded search. It is bounded
  and can miss some combinations.
- Walks are straight-line estimates at 1.2 m/s. Links in the itinerary open an
  external walking map on request. Within the airport area the planner limits
  walking links to 250 m to avoid suggesting shortcuts across terminals.
  Short crossings and entrances still require confirmation.

## Data and maintenance

`npm run build:planner` reads the June 30, 2026 TransJakarta network, catalog
and geometry sidecar under `public/artifacts`. It writes 256 lines, 7,952
stop records and 720 patterns to `public/artifacts/planner/bus.json`, plus
eight on-demand geometry files. The compiler rejects expired services at
the snapshot date and retains service windows when the source gives a
single unambiguous span. The planner does not filter by the current time.
The earlier `/api/route-guide` and `/api/journeys` APIs remain available.

Ride times use elapsed stop times when valid. Wait estimates use half the
typical headway where present. Otherwise the worker applies mode-specific
speed, dwell and wait assumptions. Changes add 90 seconds before the next
wait. The [rail research](data/jakarta-rail-sources.md) includes September
2026 operator references and OpenStreetMap route evidence. Some rail patterns
rely on mapped data alone. Coverage is partial. Missing geometry is drawn
between stops.

The Jakarta and airport corridor base map uses compressed OpenFreeMap vector tiles under
`public/artifacts/planner/map`. Run `node scripts/planner/fetch-map.mjs` for
an optional refresh with network access. Other areas and zoom levels request
tiles directly. A canceled tile cannot cancel the shared tile directory lookup.
Failed loads can be retried on the map and retry automatically on reconnect.
Map data comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
via [OpenMapTiles](https://openmaptiles.org/) and [OpenFreeMap](https://openfreemap.org/).
Shared trip URLs contain the selected coordinates and filters.
