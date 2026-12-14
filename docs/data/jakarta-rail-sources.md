# Jakarta rail data source research

Initial acquisition 2026-09-26; follow-up 2026-09-30. Scope: Greater Jakarta KRL, MRT Jakarta, LRT Jabodebek,
and LRT Jakarta (the two LRT systems are separate).

**September 30 update:** [further research](jakarta-rail-sources/2026-09-30/README.md)
adds 201 mapped entrance points, 123 station-area relations, station-code
evidence, a successful MRT API snapshot with all 13 stations and 6,024
directional departure entries, and 146 LRT Jakarta timetable rows from an official sheet valid from
September 19. That sheet explicitly bypasses **Pramuka, Matraman, and
Proklamasi**. The 11 LRT Jakarta coordinate candidates below are mapped
infrastructure, with only eight stations having published stopping times in
that edition. The OSM route patterns are not authoritative service patterns.

Public coordinates do exist. The useful approach is to reconcile operator
station identities and current service information with government GIS and
OpenStreetMap coordinates, then manually review gaps. No complete, current,
public operator GTFS feed for these rail systems was verified in this search.

## Deeper search: 125 coordinate candidates and route geometry

The second pass successfully downloaded data from the **direct OpenStreetMap
API**, without depending on Overpass. It produced a broader candidate catalog:

| System        | Distinct names within system | What was acquired                                                                                                        |
| ------------- | ---------------------------: | ------------------------------------------------------------------------------------------------------------------------ |
| KRL           |                           83 | Bogor/Nambo, Cikarang loop in both directions, Rangkasbitung, Tangerang, Tanjung Priuk; two supplementary station points |
| MRT Jakarta   |                           13 | Ordered stops and track ways for Lebak Bulus–Bundaran HI                                                                 |
| LRT Jabodebek |                           18 | Both Cibubur and Bekasi branches, with shared stations grouped                                                           |
| LRT Jakarta   |                           11 | Kelapa Gading–Manggarai, including all five extension stops                                                              |

These are **125 candidate station-name groups, not 125 surveyed station
entrances or a certified complete current network**. Most source points are
`public_transport=stop_position` nodes on the track. Alternative directional
points remain available in the evidence file. Exact names are grouped only
within the same system; the lowest node ID is chosen as a reproducible
representative, not as an accuracy ranking. Service and entrance review remain.

New files:

- [125 coordinate candidates](jakarta-rail-sources/osm-station-candidates.csv).
- [12 representative ordered route patterns](jakarta-rail-sources/osm-route-patterns.json), preserving repeated stops in loop services.
- [873 track segments](jakarta-rail-sources/osm-track-segments.geojson), with OSM way IDs and route membership. These are individual ways, not stitched or direction-oriented GTFS shapes.
- [176 underlying stop nodes](jakarta-rail-sources/osm-stop-evidence.json), retaining tags, coordinates, revisions, and update timestamps.
- [All 18 LRT Jabodebek operator IDs matched to coordinate candidates](jakarta-rail-sources/lrt-jabodebek-coordinate-matches.json). Explicit aliases handle Jati Mulya/Jatimulya, Jati Bening Baru/Jatibening Baru and differing sponsor labels. These are name matches pending positional review.
- [OSM provenance and checksums](jakarta-rail-sources/osm-provenance.json). OSM-derived files are ODbL, attributed to OpenStreetMap contributors.

Representative primary source relations:

| Pattern                                        | OSM relation                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| KRL Bogor → Jakarta Kota                       | [16877212](https://www.openstreetmap.org/relation/16877212)                                                              |
| KRL Nambo → Jakarta Kota                       | [16877213](https://www.openstreetmap.org/relation/16877213)                                                              |
| KRL Cikarang loops via Manggarai / Pasar Senen | [15094545](https://www.openstreetmap.org/relation/15094545), [2922163](https://www.openstreetmap.org/relation/2922163)   |
| KRL Rangkasbitung, both directions             | [2922215](https://www.openstreetmap.org/relation/2922215), [15094546](https://www.openstreetmap.org/relation/15094546)   |
| KRL Tangerang                                  | [17193463](https://www.openstreetmap.org/relation/17193463)                                                              |
| KRL Tanjung Priuk                              | [17193008](https://www.openstreetmap.org/relation/17193008)                                                              |
| MRT Jakarta                                    | [9677669](https://www.openstreetmap.org/relation/9677669)                                                                |
| LRT Jakarta                                    | [10693160](https://www.openstreetmap.org/relation/10693160)                                                              |
| LRT Jabodebek Cibubur / Bekasi                 | [16036440](https://www.openstreetmap.org/relation/16036440), [16079479](https://www.openstreetmap.org/relation/16079479) |

To download a relation with its direct members and the nodes of member ways:
`GET https://api.openstreetmap.org/api/0.6/relation/10693160/full.json`.
A route-master response contains child relations, but does not recursively
expand all of their geometry: request the individual route relations too.
Raw downloads are preserved locally under
`var/transit/research/jakarta-rail-2026-09-26/osm/` (gitignored).

Observed gaps are preserved rather than silently repaired:

- The selected Nambo relation omits **Pondok Rajeg**. Its separate
  [station node 1228345121](https://www.openstreetmap.org/node/1228345121)
  supplies coordinates and station code `PDRG`. The
  [Transport Ministry](https://www.kemenhub.go.id/index.php/post/read/menhub-resmikan-stasiun-pondok-rajeg%2C-jabodetabek-semakin-terhubung)
  confirms its reactivation in October 2024.
- Both selected Rangkasbitung patterns omit **Cikoya** from their stop-member
  sequences, despite [stop node 10312804557](https://www.openstreetmap.org/node/10312804557)
  appearing on the track geometry. It is included as a supplementary point.
- **Pasar Senen** appears in one selected Cikarang loop pattern and not the
  other. Preserve direction-specific stopping patterns.
- **Jatake** is represented. Its
  [January 28, 2026 opening](https://satpolpp.bantenprov.go.id/index.php/berita/peresmian-pengoperasian-stasiun-kereta-api-jatake)
  is documented by the Banten government. **Karet** is absent from the selected
  current OSM loop patterns, consistent with the service notice below.

## More than station names: official timetables and other leads

The [official KAI Commuter February 2026 timetable PDF](https://kci.id/files/download/documents/Jadwal%20Commuter%20Line%20Jabodetabek%20-%20Februari%202026.pdf)
downloaded successfully even though the station API returned 403. Its 13 pages
contain train IDs, station codes, per-station times, pass-through entries, and
weekday/weekend/holiday exceptions. For example, the Nambo timetable explicitly
includes `PDRG`, and some trips are marked cancelled on weekends/public holidays.
This is a usable historical source for reconstructing trips, not just a list
of names. It is **not verified as the current timetable**; September service
changes and Karet's closure require later notices or a newer edition.

The PDF is saved locally as
`var/transit/research/jakarta-rail-2026-09-26/krl-official-feb2026.pdf`.
[Additional provenance](jakarta-rail-sources/additional-source-provenance.json)
records its checksum and the Wikidata query below.

- **Wikidata:** a successful query for network `Q20427104` plus coordinate
  property `P625` returned [19 coordinate records](jakarta-rail-sources/wikidata-jabodebek-query.json),
  covering the 18 Jabodebek station names plus planned Gunung Putri. Halim is
  represented as a railway-complex entity, so it needs positional review.
  This is an additional candidate source, not independent field verification;
  OSM and Wikidata may share contributors or sources.
  [Structured Wikidata is CC0](https://www.wikidata.org/wiki/Wikidata:Licensing).
- **OpenStudy:** its public [rail GTFS generator](https://github.com/taufik-adinugraha/openstudy/blob/main/cases/transit-equity/pipeline/gtfs_rail.py)
  confirms a community path to a frequency-based feed using OSM stops and
  estimated run times. Inspection shows generated time estimates, not an
  operator timetable. Its [methodology](https://openstudy.id/transit/article/)
  identifies timing bias, so this is a reference implementation rather than
  an exact-schedule source.
- **jaGOdetabek:** its [source disclosure](https://jagodetabek.id/informasi)
  describes operator timetable snapshots and OSM rail coordinates across both
  LRT systems. A public bulk download/API was not verified; this is a
  cross-check lead, not an acquired dataset.
- **Comuline:** [public source](https://github.com/comuline/api) describes
  station/schedule ingestion, but its documented API host failed TLS access
  in this session. No working alternative live KRL API was verified.

The remaining work is primarily identity matching, current service validation,
and entrance/transfer mapping, rather than manually locating every station.

## Downloaded data

The [DKI DPMPTSP transport layer](https://gis-dpmptsp.jakarta.go.id/arcgis/rest/services/Hosted/Transportasi_Umum_Jakarta_v2/FeatureServer/0)
supports unauthenticated GeoJSON queries. The station query returned 110 point
features, including planned infrastructure and other railway categories.

| Source category     | Records | Coverage limitation                                                       |
| ------------------- | ------: | ------------------------------------------------------------------------- |
| KRL                 |      45 | DKI-focused, not the whole commuter network; duplicates and stale entries |
| MRT phase 1         |      13 | All 13 phase-1 station names represented                                  |
| LRT Jabodebek       |      10 | Incomplete against the operator's 18 station tabs                         |
| LRT Jakarta phase 1 |       6 | Original section only; missing the five new extension stations            |
| Planned LRT / MRT   |      34 | Excluded from coordinate candidate CSV                                    |
| Airport / mainline  |       2 | Excluded from coordinate candidate CSV                                    |

Files in [jakarta-rail-sources](jakarta-rail-sources/):

- [Original GeoJSON response](jakarta-rail-sources/dki-stations-2026-09-26.geojson): all 110 features, unchanged.
- [Coordinate candidate CSV](jakarta-rail-sources/coordinate-candidates.csv): 74 records from the four requested system categories, all marked `unreviewed`.
- [LRT Jabodebek station list](jakarta-rail-sources/lrt-jabodebek-stations.json): 18 station IDs and names extracted from official schedule-page tabs; display order is not route order.
- [Provenance](jakarta-rail-sources/provenance.json): exact query, checksums, category counts, and acquisition outcomes.

**Use `geometry.coordinates`, not the attribute columns named `latitude` and
`longitude`.** The downloaded layer includes zero-valued coordinate attributes
despite valid point geometry. The query requested `outSR=4326`; GeoJSON uses
longitude, latitude order. All 110 geometries were checked for point type,
plausible regional bounds, and unique feature IDs. These checks do not establish
station identity, positional accuracy, or current passenger service.

The layer contains Tanjung Priok twice in its KRL category and includes Karet,
Mampang, and Cipinang. Do not treat membership in `STASIUN KRL` as proof of
current KRL service. The source cites a 2020 regulation/map in its `sbdata`
field; this download date is not a source freshness guarantee. Its metadata
has no explicit reuse license (`copyrightText` is empty).

## Operator sources and live checks

| System        | Source                                                                                                              | What is available / verified                                                                                                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| KRL           | [Station API](https://kci.id/api/krl/stations), `/api/krl/schedules?stationid=DU&timefrom=00%3A00&timeto=23%3A59`   | Existing repo adapter and fixtures contain IDs, names, region/enabled flags and per-station train observations. Live station requests to both bare and `www` hosts returned HTTP 403 here; current station count and schedule freshness were not verified.        |
| MRT           | [Operator site](https://www.jakartamrt.co.id/), [station directory](https://bisnis.jakartamrt.co.id/location)       | Directory lists 13 stations. Existing adapter uses the operator's `beweb-dev.jakartamrt.co.id/middleware/api/datum` endpoint for names, slugs and directional weekday/weekend departures. Live API and legacy `/id/val/stasiuns` requests returned HTTP 403 here. |
| LRT Jabodebek | [Departure page](https://lrtjabodebek.kai.id/jadwal-keberangkatan), [operator FAQ](https://lrtjabodebek.kai.id/faq) | Departure HTML downloaded successfully; 18 unique station tabs and departure-time text were present. The existing adapter treats departures as lacking destination/line assignment, so they cannot be assumed to define end-to-end trips.                         |
| LRT Jakarta   | [Route page](https://www.lrtjakarta.co.id/peta.html), [official link directory](https://linktr.ee/lrtjkt)           | Public maps and timetable links exist. Direct route-page download returned HTTP 403 here. Older FAQ pages describe only six stations and are stale.                                                                                                               |

The full LRT Jabodebek HTML is saved locally at
`var/transit/research/jakarta-rail-2026-09-26/lrt-jabodebek-schedule.html`
(gitignored); its checksum is in the provenance file. This research did not
validate every departure or build a routable timetable.

## Current-service corrections

- **LRT Jakarta has 11 mapped station locations, not necessarily 11 served stops.** The [DKI opening announcement](https://www.jakarta.go.id/siaran-pers/7039-SP-HMS-09-2026)
  confirms the Kelapa Gading–Manggarai service opened on September 16, 2026.
  The [government's station list](https://www.jakarta.go.id/siaran-pers/6984-SP-HMS-08-2026)
  names Kelapa Gading, Boulevard Utara, Boulevard Selatan, Pulomas, Equestrian,
  Velodrome, Rawamangun, Pramuka, Matraman, Proklamasi, and Manggarai.
  Resolve the old Pegangsaan Dua / new Kelapa Gading naming against operator
  identities. The five extension stations have no candidates in this GIS subset.
  The subsequently acquired official September 19 timetable bypasses Pramuka,
  Matraman, and Proklamasi; see the September 30 correction above.
- **Karet must not be accepted as a currently served stop from an old map.**
  The [KAI Commuter news index](https://www.kci.id/id/informasi-publik/berita?page=3)
  contains its August 29, 2026 announcement moving boarding/alighting to
  Sudirman Baru/BNI City from September 1 during integration work.
- **Eight LRT Jabodebek names are missing from the matching GIS category:**
  Kuningan, Ciliwung, Harjamukti, Jati Bening Baru, Cikunir 1, Cikunir 2,
  Bekasi Barat, and Jati Mulya. Names in a planned-LRT category must not be
  automatically substituted for them.

## Coordinates beyond the government layer

[OpenStreetMap's Jakarta transit mapping page](https://wiki.openstreetmap.org/wiki/Public_transport_in_Jakarta)
documents KRL, MRT, and LRT route relations. OSM station nodes and station-area
geometries are useful candidates for the suburban KRL network and missing LRT
stations. Preserve OSM type/ID and snapshot date when matching; a way's bounding
box center is not a surveyed entrance.

This repo already has 16 railway-station features in
`var/places/source/jabodetabek-20260718.extract.json`, including two different
features named Cawang. That seed extract is not a complete station catalog.
Initial bulk Overpass acquisition was unsuccessful (HTTP 406
from `overpass-api.de`; HTTP 504 from `overpass.kumi.systems`). No fresh OSM
completeness claim is made for those attempts. The successful direct-API
acquisition above supersedes the initial coordinate gap findings.
[OSM data is licensed ODbL](https://www.openstreetmap.org/copyright)
and requires attribution and applicable database-license compliance.

Another discoverable source is
[mini-jabodetabek's KRL station table](https://github.com/stndaru/mini-jabodetabek/blob/master/src/data/krl.ts).
Its source explicitly labels coordinates approximate and hand-curated for a
simulation. It is a candidate cross-check, not a verified routing coordinate
source; its coordinates were not added to the CSV.

## Integration recommendation

1. Keep separate operator namespaces for `krl`, `mrt`, `lrt-jabodebek`, and
   `lrt-jakarta`. The existing `src/import/train/lrt/adapter.ts` covers only
   Jabodebek; its generic `lrt` name must not hide the Jakarta system.
2. Establish current station membership from operator data and dated service
   notices. The old plan's 115 KRL records are not a verified count of currently
   served Greater Jakarta stations.
3. Join by operator ID where possible, otherwise explicit reviewed aliases plus
   location and system. Keep base names separate from changing sponsor names.
   Do not merge identically named stations across systems (Cawang, Dukuh Atas,
   Manggarai, Setiabudi, etc.) just because their labels match.
4. Use the GIS points and OSM as coordinate candidates, record source and review
   status per point, and manually resolve missing/ambiguous matches. Maintain
   separate entrance coordinates and transfer links for walking access.
5. Curate ordered line membership separately. Alphabetical station lists,
   station-tab display order, and proximity do not establish train stop order.

This adds research data only; it does not publish a rail network or modify the
application's canonical stations, imports, or routing behavior.
