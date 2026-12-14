# Jakarta rail research follow-up — September 30, 2026

This pass adds station-area membership, station identifiers, entrance coordinates,
a fresh MRT API snapshot, and a dated official LRT Jakarta timetable. It also corrects the assumption that
every mapped LRT Jakarta station is currently a passenger stop.

## MRT API acquisition succeeded

The [operator website's station endpoint](https://beweb-dev.jakartamrt.co.id/middleware/api/datum?fields%5B%5D=id&fields%5B%5D=slug&fields%5B%5D=name&fields%5B%5D=object&filters%5Bfield%5D%5Bslug%5D=stasiun&locale=id)
returned HTTP 200 on September 30. Including `fields[]=object` returned all
station details in one response: 13 records, matching the pagination total.
The earlier HTTP 403 outcome was not a permanent blocker.

- [Station IDs, slugs, names, and departures](mrt-official-stations-and-departures.json):
  48 directional weekday/weekend lists containing 6,024 time entries. These
  are per-station departures, not 6,024 unique trains. The raw lists, including
  second precision, are preserved.
- [All 13 current MRT station IDs matched to coordinate candidates](mrt-coordinate-matches.csv):
  explicit station-name aliases link the operator identities to the September
  26 OSM coordinate snapshot. Coordinate data is ODbL with attribution to
  OpenStreetMap contributors.

The response does not supply an effective date or expiry in the fetched fields;
a successful fresh retrieval does not prove the timetables themselves were
recently updated. It also lacks train IDs that establish end-to-end trips.

Two source-quality problems matter for integration:

1. All 13 `maps` fields contain the identical Google Maps short link. They are
   unsuitable as station-specific coordinate evidence and were not used.
2. First/last-train summary fields repeat across many stations and can disagree
   with the detailed departure lists. For example, Cipete Raya's
   `firstRatanggaEnd` says `05:02`, while `weekdaysEnd` starts `05:06:10`.
   Both are retained; the summary fields must not silently override departures.

Legacy third-party MRT integer IDs also differ from these current IDs. For
example, ID 38 means Istora Mandiri here, whereas an older public API wrapper
used 38 for Dukuh Atas. Match within the source namespace and snapshot; do not
join different generations of MRT APIs on the bare integer ID.

## Official LRT Jakarta timetable acquired

The operator's [official link page](https://linktr.ee/lrtjkt) links to a public
[timetable folder](https://drive.google.com/drive/folders/1gZnM3zLUC1wwksAzZXhnL-4vR-LchaLO).
On September 30 it contained
[Jadwal LRT Printable 18 September 2026.pdf](https://drive.google.com/file/d/1mBXkx0-9OHVZCXrU-1FCK2yzHjCZMcfh/view).
The visible effective date is **September 19, 2026**. The PDF is text-based, so
its tables can be extracted without OCR. It was also rendered and visually
inspected to check the table layout, legend, and pass-through markers.

The [extracted table cells](lrt-jakarta-timetable-cells.csv) contain:

- 146 unique train rows, with operator KA numbers and direction.
- 1,606 cells: 1,093 scheduled times, 348 `Ls.` pass-through entries, and
  165 `-` cells where no time is published.
- Eleven station-code columns in each direction, with sequences preserved.
- An effective start date and Asia/Jakarta timezone. This sheet does not specify
  an operating-day calendar or expiry; those are not invented in the export.

**Service correction:** the sheet explicitly says trains do not stop at
Pramuka, Matraman, or Proklamasi. The 11 mapped station names in the earlier
catalog therefore correspond to **eight stations with published stopping
times in this timetable**. The older OSM route pattern includes all eleven as
stop members and must not be treated as an authoritative passenger stopping
pattern. Keep those three coordinate records as physical infrastructure, but
do not enable boarding/alighting based solely on OSM membership.

| Code | Station                         | Evidence in this edition                                |
| ---- | ------------------------------- | ------------------------------------------------------- |
| KPG  | Kelapa Gading                   | Scheduled times                                         |
| BVU  | Boulevard Utara Summarecon Mall | Scheduled times                                         |
| BVS  | Boulevard Selatan               | Scheduled times                                         |
| PUM  | Pulomas                         | Scheduled times                                         |
| EQT  | Equestrian                      | Scheduled times                                         |
| VLD  | Velodrome                       | Scheduled times on some rows; other rows contain dashes |
| RWM  | Rawamangun                      | Scheduled times                                         |
| PKA  | Pramuka                         | Pass-through, no scheduled stop time                    |
| MAT  | Matraman                        | Pass-through, no scheduled stop time                    |
| PKM  | Proklamasi                      | Pass-through, no scheduled stop time                    |
| MGI  | Manggarai                       | Scheduled times                                         |

Source inconsistencies remain visible. The Pramuka column and key use `PKA`,
while the footer uses `PRM`; the export retains the column code. Some late
toward-Manggarai rows stop publishing times after Equestrian, despite the table
heading naming Velodrome/Manggarai. No missing terminal time is interpolated.
The PDF metadata title contains “Draft Excel”; the operator-linked public
filename, visible effective date, and metadata distinction are recorded.

An [official route map](https://drive.google.com/file/d/1M1kMSOqWo7lGUMZxRVQHUMmCwOuVLR3M/view)
was downloaded through the same operator link page. Its schematic geography is
useful for names and interchange context, not for measuring coordinates.

## Station features and entrances

For each of the 125 earlier coordinate representatives, the direct OSM API
returned its parent relations. Filtering for `public_transport=stop_area`
identified 123 station areas, all downloaded successfully. Their direct
members establish explicit associations between a track stop, station feature,
platform, and entrance. No nearest-name or nearest-distance assignment was
used to create these associations.

| System        | Station groups searched | Groups with an area | Groups with mapped entrance members | Entrance points |
| ------------- | ----------------------: | ------------------: | ----------------------------------: | --------------: |
| KRL           |                      83 |                  81 |                                   7 |              14 |
| MRT Jakarta   |                      13 |                  13 |                                  13 |              79 |
| LRT Jabodebek |                      18 |                  18 |                                  18 |              69 |
| LRT Jakarta   |                      11 |                  11 |                                   8 |              39 |
| Total         |                     125 |                 123 |                                  46 |             201 |

Files:

- [Entrance candidates](entrance-candidates.csv): 201 unique OSM node points,
  linked to station-area IDs and the original candidate stop ID. Includes
  original `access`, `wheelchair`, `entrance`, and `ref` tags where present.
- [Station features and codes](station-features-and-codes.csv): 121 station
  features found inside those areas. Of these, 94 have a `ref` or `railway:ref`
  value: 77 KRL, 13 MRT, 3 LRT Jakarta, and 1 LRT Jabodebek. These are OSM
  identifiers, not automatically verified operator API IDs. The two tag fields
  are kept separate rather than assuming they are interchangeable.
- [Station-area evidence](station-area-evidence.json): relation membership,
  source tags, versions, timestamps, and node coordinates. Account metadata
  about OSM contributors is omitted.
- [Provenance](provenance.json): source URLs, snapshot hashes, effective-date
  evidence, acquisition counts, and unresolved timetable details.

The chosen Pondok Rajeg and Rawa Buntu points have no parent stop-area relation.
This is a mapping gap, not proof that the stations lack entrances. Many KRL
areas also omit entrances. Additional entrances may exist outside these
relations; this is not a complete inventory of every nearby mapped feature.

Of the entrance nodes, 114 have no wheelchair tag and 180 have no access tag.
Missing tags mean unknown, not accessible. A mapped entrance also does not prove
opening hours, public availability, connectivity to a footpath, or an accessible
path through the station. Stations that a timetable bypasses remain in this
physical-infrastructure dataset.

## Acquisition and limits

The useful read-only API path is:

1. `GET https://api.openstreetmap.org/api/0.6/node/{stopNodeId}/relations.json`
2. Select relations tagged `public_transport=stop_area`.
3. `GET https://api.openstreetmap.org/api/0.6/relation/{relationId}/full.json`
4. Retain members with role `entrance` or `railway=subway_entrance`, and keep
   station features separately from track stop positions.

The resulting OSM data is [ODbL](https://www.openstreetmap.org/copyright),
attributed to OpenStreetMap contributors. Timetable reuse terms were not
specified in the downloaded sheet. Original operator PDFs and OSM responses
are preserved locally under `var/transit/research/jakarta-rail-2026-09-30/`
(gitignored); source URLs and checksums are committed.

The [live endpoint checks](live-api-checks.json) record KRL returning HTTP 429
(no further retries), MRT returning all 13 station records, and LRT Jabodebek
returning an HTML schedule with 18 station tabs. A fresh copy of that Jabodebek
HTML is saved locally, but its departure rows were not fully revalidated here.
No newer KRL timetable was acquired. The earlier KRL February PDF remains a
historical baseline, and the new LRT table applies only to LRT Jakarta, not LRT
Jabodebek. No station, entrance, timetable, or walking-transfer
record from this research has been published into application routing.
