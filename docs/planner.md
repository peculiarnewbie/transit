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

Shared trip URLs contain the selected coordinates and filters.

## Map delivery

The first three options share one view. Comparing them keeps the street
canvases and any manual zoom in place. **Fit trip** frames the selected
journey. The planner warms the bus geometry for the first three options and
retains up to 24 recently decoded map tiles for panning back.

The app serves 25 frequently used zoom 12 tiles for Jakarta and the airport
from `public/artifacts/planner/map`. Other tiles in the region come directly
from the `transit-jabodetabek` R2 bucket at `transit-maps.peculiarnewbie.com`.
The map chunk includes the PMTiles header and root directory. Each tile then
needs one HTTP range read. The archive covers zooms 8–14. Each tile spans
1,024 CSS pixels, so the map displays these at zooms 10–16 and scales them
at the extremes. OpenFreeMap supplies tiles outside the region and handles
fallback if a range fails. Failed tiles retry on reconnect or by tapping Retry.

Map data comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
via [OpenMapTiles](https://openmaptiles.org/) and [OpenFreeMap](https://openfreemap.org/).

### Refresh the regional archive

Use the [PMTiles CLI](https://docs.protomaps.com/pmtiles/cli) and a dated
OpenFreeMap planet snapshot. These commands reproduce the current extract.
When refreshing, update the snapshot and use a new filename. Older app
versions still refer to byte offsets in their original archive.

```sh
mkdir -p var/transit
snapshot=20261122_124456_pt
file=var/transit/jabodetabek-20261122.pmtiles
pmtiles extract "https://btrfs.openfreemap.com/areas/planet/$snapshot/tiles.pmtiles" "$file" \
  --bbox=106.35,-6.86,107.25,-5.89 --minzoom=8 --maxzoom=14
pmtiles verify "$file"
node scripts/planner/index-map.mjs "$file"
```

Refresh the test tile at zoom 13, column 6517, row 4249 and its expected
byte range with the same archive. Run the map tests before deploying.
Upload the exact indexed file unmodified, with no extra compression.

```sh
npx wrangler r2 object put "transit-jabodetabek/${file##*/}" --remote --file "$file" \
  --content-type application/vnd.pmtiles --cache-control 'public, max-age=31536000, immutable'
```

The read-only browser origins are listed in `scripts/planner/map-cors.json`.
After any hostname changes, apply the file with `npx wrangler r2 bucket cors set
transit-jabodetabek --file scripts/planner/map-cors.json`. Verify a tile range
returns HTTP 206 from both staging and production before switching the app.
