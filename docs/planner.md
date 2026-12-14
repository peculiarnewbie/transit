# Jakarta passenger planner

The SolidStart home page loads a local transit network in a Web Worker.
The same worker indexes stop names once and returns local suggestions as
the passenger types. Only the optional `/api/geocode` request waits for a
130 ms pause, starting with the second character. Editing or leaving the
field cancels the previous request. The list keeps its height and disables
outdated suggestions until there are results for the new query. Matching
map names can stay on screen while the geocoder refreshes their ranking.
The geocoder supplies coordinates only. It cannot add transit services.
Its OSM data and rebuild steps are in [data/geocoder.md](data/geocoder.md).

When a stop and a distant map feature share a name, the stop ranks first.
For example, the Lebak Bulus neighbourhood is about 1.5 km from the stop.
If a saved or shared trip to the neighbourhood has no results, the planner
checks the matching stop first without moving the original pin.

The offline landmarks include [Lippo Mall Nusantara](https://www.wikidata.org/wiki/Q19730953).
Searching for its [former name, Plaza Semanggi](https://enjoy.jakarta.go.id/article/lippo-mall-nusantara),
also finds the mall. Semanggi remains a separate bus stop.

## Nearby stops when a trip has no routes

The worker first returns the result for the chosen pins. Only an empty
result triggers a check for alternative stops within 5 km of each pin.
Stops inside the selected walk limit were already part of the original
search. The worker checks boarding and alighting in the requested direction,
respects service exclusions and transfer limits, and prefers changing one
endpoint. If both ends need to change, the two stops appear together.

The planner checks up to six candidates with the normal route search and
offers up to two choices that actually use the advertised stops. A new trip
interrupts pending checks. Selecting a choice moves the indicated pin or
pins and keeps the filters. Distances to the stops are straight-line
estimates. The journey time leaves out travel between an original pin and
its replacement stop.

For the BSD junction pin to Bundaran HI, the default 2 km walk misses
Cisauk (KRL R) and Serpong BSD (S11) by about 140 m. Both are suggested.
The closer Edutown 1 stop disallows boarding in this snapshot.

## Rail lines

Open **Filters** and expand KRL or LRT to choose individual services. The
checkbox on the right selects or clears the entire group. MRT Jakarta has
one North–South service in the current network. Airport trains and Skytrain
retain their own mode. Shared URLs and saved routes use the same line IDs
as **Find routes without** in the journey details.

The badges follow the [August 2026 Jakarta integration map](https://transportforjakarta.or.id/wp-content/uploads/2026/09/2026-08c-Peta-Integrasi-Jakarta-FDTJ-Web-3.pdf).
The planner uses darker shades for contrast. Bogor and Nambo both use B
on the map and appear separately in filters and journey summaries. The two
directions of the Cikarang loop share one filter. The [Jabodebek branches](https://lrtjabodebek.kai.id/informasi-peta-rute)
share stations between Dukuh Atas and Cawang. Turning one branch off leaves
the other available along the shared stretch.

## Checking journeys

Run `npm run verify:trips` to exercise the production snapshot with an
unavailable geocoder. The named cases use the same local result ordering and
network as the home page. The route assertions below are regression targets.
The examples supply only the two place names, so changing a filter reruns
the ordinary planner.

| Trip                              | Expected choice                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| Lebak Bulus → Tomang Raya         | Direct 8 toward Pasar Baru on a variant serving Tomang Raya, plus MRT and 10H via Senayan |
| JIS → Blok M                      | KRL and MRT at the 2 km default, plus 14A → 1 at Monas and 14 → 1P via Senen              |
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
  of each endpoint. The default is 2 km at either end. The filter ranges
  from 300 m to 5 km and also limits all-walking journeys. Walks between rides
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
- TransJakarta buses that visit the same stops in order with the same number
  of transfers share a card, even when the transfer happens at a different
  stop. The planner allows 75 m between platforms and up to 120 m difference
  in total walking. The card lists the other lines after each leg's badge,
  up to three and then "+N", with a dashed outline for limited or premium
  services. It names one transfer stop and counts the others.
  **Details → Other buses on this route** lets riders choose a complete
  itinerary with its own directions and service warnings.
  For Tomang Raya 2 → Semanggi, 10H with 9A, 9, S61 or 1W shares one card.
  Staying on 10H and walking from Gerbang Pemuda is a separate choice.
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
journey. The planner warms bus geometry for those choices and cancels
queued reads when they change. Shared, in-flight geometry can still serve
the selected route.

On phones, tap **Routes** to give the map more room. The selected duration
and lines stay visible. Tap that summary or **Show routes** to reopen the
list. The diagonal arrows toggle fullscreen, the route icon fits the trip,
and the crosshair sets the origin to the device location.

The map labels boarding, transfer and arrival stops first. Close platforms
share a label until zooming separates them. The layout accounts for the
map controls and places optional intermediate names last. It runs when the
view settles so dragging and zooming do not require repeated text measurement.

One grid selects the map detail for the current zoom. The camera and tile
grid normally stay inside the rectangular Jabodetabek extract. Trips using
Citeras or Rangkasbitung can extend the western boundary to include those
KRL stations. The camera can also zoom out enough to fit long trips on
narrow screens.

Wheel gestures scale the current view around the pointer each animation
frame. Leaflet requests detail at the final zoom after 80 ms without input.
A 49 KiB regional overview fills newly exposed areas. The renderer holds
pending paint jobs during zoom, so obsolete tiles can be dropped before
spending time drawing them. On a Leaflet upgrade, verify cursor anchoring,
reversal and interruption by dragging, since wheel handling uses the same
internal movement hooks as Leaflet 1.9's pinch handler.

A separate worker loads up to three visible tiles at a time, starting near
the center. It draws into OffscreenCanvas and transfers completed bitmaps
to the page. Unloading a tile cancels its queued or in-flight work. Browsers
without worker rendering draw one tile at a time on the page. The map keeps
up to 24 decoded tiles to reuse when panning back.

The app serves the 25 zoom 12 tiles covering central Jakarta and the airport,
plus their 13 zoom 10 and 11 parents, from `public/artifacts/planner/map`.
Only visible tiles are requested. Other regional tiles come directly from
the `transit-jabodetabek` R2 bucket at `transit-maps.peculiarnewbie.com`.
The renderer includes the PMTiles header and root directory, so each tile
needs one HTTP range read. The archive covers zooms 8–14. Each tile spans
1,024 CSS pixels, so the map displays these at zooms 10–16 and scales them
at the extremes. OpenFreeMap supplies missing tiles and handles failed
ranges. Failed tiles retry on reconnect or by tapping Retry.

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

The indexing script also regenerates the zoom 10 and 11 vector tiles and
the WebP overview from that archive. The original zoom 12 tiles can be refreshed separately
with `node scripts/planner/fetch-map.mjs`.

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
