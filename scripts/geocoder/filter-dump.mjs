// Reads a Photon JSONL dump on stdin and writes the Jabodetabek part to stdout.
// The header and country records pass through unchanged. A Place record keeps
// only the items whose centroid lies inside the bounding box. Records with no
// items left are dropped.

// The same box as the OSM place extract (docs/data/passenger-places.md).
const [west, south, east, north] = [106.38, -6.8, 107.18, -5.95];

// Split on "\n" only. readline also breaks at "\r", U+2028 and U+2029, which
// appear unescaped inside some OSM names.
async function* lines(input) {
  input.setEncoding("utf8");
  let rest = "";
  for await (const chunk of input) {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  if (rest) yield rest;
}

let total = 0;
let kept = 0;
for await (const line of lines(process.stdin)) {
  const text = line.trim();
  if (!text) continue;
  if (text.startsWith('{"type":"NominatimDumpFile"') || text.startsWith('{"type":"CountryInfo"')) {
    process.stdout.write(`${text}\n`);
    continue;
  }
  total++;
  const record = JSON.parse(text);
  if (record.type !== "Place") continue;
  const items = record.content ?? [];
  const inside = items.filter(({ centroid }) => {
    if (!Array.isArray(centroid) || centroid.length !== 2) return false;
    const [lon, lat] = centroid;
    return west <= lon && lon <= east && south <= lat && lat <= north;
  });
  if (!inside.length) continue;
  kept++;
  const out =
    inside.length === items.length ? text : JSON.stringify({ ...record, content: inside });
  if (!process.stdout.write(`${out}\n`))
    await new Promise((resolve) => process.stdout.once("drain", resolve));
}
process.stderr.write(
  `Kept ${kept.toLocaleString("en")} of ${total.toLocaleString("en")} place records\n`,
);
