#!/usr/bin/env bash
# Rebuilds public/artifacts/geocoder/jabodetabek.idx from GraphHopper's Photon
# dump of Indonesia. See docs/data/geocoder.md.
#
#   scripts/geocoder/build-shard.sh                 # download the latest dump
#   scripts/geocoder/build-shard.sh path/to/dump.jsonl.zst
#
# Needs git, cargo, curl, zstd and node. Downloads and the tachyon build live
# under var/geocoder/ (not committed).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$root/var/geocoder"
output="${GEOCODER_OUTPUT:-$root/public/artifacts/geocoder/jabodetabek.idx}"
dump_url="https://download1.graphhopper.com/public/asia/indonesia/photon-dump-indonesia-1.0-latest.jsonl.zst"
# crates/tachyon-wasm copies its search code from this commit. A newer tachyon
# can change the .idx format, so update both together.
tachyon_repo="https://github.com/marselnenaj/tachyon.git"
tachyon_commit="5c909f10291f8cce525e5824a382725c4366b1af"
user_agent="transit-geocoder-build/1.0"

mkdir -p "$work"

tachyon_dir="$work/tachyon"
if [[ ! -d "$tachyon_dir/.git" ]]; then
  git clone --quiet "$tachyon_repo" "$tachyon_dir"
fi
if [[ "$(git -C "$tachyon_dir" rev-parse HEAD)" != "$tachyon_commit" ]]; then
  git -C "$tachyon_dir" fetch --quiet origin
  git -C "$tachyon_dir" checkout --quiet --detach "$tachyon_commit"
fi
cargo build --quiet --release --manifest-path "$tachyon_dir/Cargo.toml"
tachyon="$tachyon_dir/target/release/tachyon"

data_date() {
  # head stops reading early, so ignore zstd's broken-pipe exit status.
  { zstd -dc "$1" 2>/dev/null || true; } | head -n 1 |
    sed -n 's/.*"data_timestamp":"\([^"]*\)".*/\1/p'
}

if [[ $# -ge 1 ]]; then
  dump="$1"
else
  latest="$work/photon-dump-indonesia-latest.jsonl.zst"
  curl -fSL --progress-bar -A "$user_agent" -o "$latest.part" "$dump_url"
  mv "$latest.part" "$latest"
  dump="$work/photon-dump-indonesia-$(data_date "$latest" | cut -c1-10).jsonl.zst"
  mv "$latest" "$dump"
fi

new_date="$(data_date "$dump")"
[[ -n "$new_date" ]] || { echo "No data_timestamp in $dump" >&2; exit 1; }
echo "Dump:    $dump"
echo "Data of: $new_date"
if [[ -f "$output" ]]; then
  echo "Current: $("$tachyon" info --data "$(dirname "$output")" 2>/dev/null | head -n 1 || true)"
fi

shard_dir="$(mktemp -d "$work/shard.XXXXXX")"
trap 'rm -rf "$shard_dir"' EXIT
zstd -dc "$dump" | node "$root/scripts/geocoder/filter-dump.mjs" |
  "$tachyon" build --dump - --out "$shard_dir"
"$tachyon" info --data "$shard_dir"

mkdir -p "$(dirname "$output")"
mv "$shard_dir/id.idx" "$output"
echo "Wrote $output ($(du -h "$output" | cut -f1))"
