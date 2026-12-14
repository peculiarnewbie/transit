# Planner geocoder data

`/api/geocode` searches `public/artifacts/geocoder/jabodetabek.idx` with the
Tachyon engine compiled to WebAssembly (`crates/tachyon-wasm`) inside the
`JabodetabekGeocoder` Durable Object. The index covers the Jabodetabek box
`106.38,-6.80,107.18,-5.95`.

## Source

The index is built from GraphHopper's
[Photon dump of Indonesia](https://download1.graphhopper.com/public/asia/indonesia/),
which is OpenStreetMap data under the
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/) (© OpenStreetMap
contributors). The dump's `data_timestamp` is the OSM state it contains. It
is published roughly weekly, so an OSM edit reaches the planner only after the
next dump that includes it and a rebuild.

| Index data of | Built      |
| ------------- | ---------- |
| 2026-12-06    | 2026-12-10 |

## Rebuild

```bash
npm run build:geocoder                                   # download the latest dump
scripts/geocoder/build-shard.sh path/to/dump.jsonl.zst   # use a dump on disk
```

The script needs git, cargo, curl, zstd and node. It builds tachyon at the
pinned commit under `var/geocoder/`, keeps the Place records whose centroid is
inside the box (`scripts/geocoder/filter-dump.mjs`), runs `tachyon build`,
and replaces the committed index. It prints the old and new data dates. The
same dump always produces the same bytes.

`crates/tachyon-wasm` copies tachyon's search code from the pinned commit.
Moving to a newer tachyon can change the index format, so update the commit,
the crate and the index together.

The index must stay under the 25 MiB Workers static asset limit. The
2026-12-06 index is 18.3 MiB.
