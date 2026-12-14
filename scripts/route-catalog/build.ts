import { execFile } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { compileCatalog } from "../../src/import/route-catalog/compiler.js";
import { catalogError } from "../../src/import/route-catalog/errors.js";
import { decodeCatalog } from "../../src/import/route-catalog/loader.js";
import { projectGuideLineCatalog } from "../../src/route-guide/line-profile.js";
import { renderReport } from "./report.js";

const run = Effect.fn("RouteCatalog.build")(function* () {
  const args = new Map<string, string>();
  const allowed = new Set(["--input", "--network", "--enrichments", "--output", "--report"]);
  for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i],
      value = process.argv[i + 1];
    if (!key || !value || !allowed.has(key))
      return yield* catalogError(
        "arguments",
        "build:route-catalog",
      )("Expected --input/--network/--enrichments/--output/--report <path>");
    args.set(key, value);
  }
  const input = args.get("--input") ?? "var/transit/source/transjakarta.zip";
  const network =
    args.get("--network") ?? "public/artifacts/bus-transjakarta-20260630-v2.network.json";
  const enrichments = args.get("--enrichments") ?? "scripts/route-catalog/enrichments.json";
  const read = Effect.fn("RouteCatalog.readFile")(function* (path: string) {
    return yield* Effect.tryPromise({
      try: () => readFile(path),
      catch: catalogError("readFile", path),
    });
  });
  const archive = yield* read(input);
  const networkJson = (yield* read(network)).toString("utf8");
  const enrichmentsJson = (yield* read(enrichments)).toString("utf8");
  const built = yield* compileCatalog({
    archive,
    networkJson,
    enrichmentsJson,
    networkArtifact: basename(network),
  });
  const catalog = yield* decodeCatalog(built, {
    artifact: built.network.artifact,
    sha256: built.network.sha256,
    generatedAt: built.network.generatedAt,
    routeIds: Object.keys(built.routes),
  });
  const output =
    args.get("--output") ?? `public/artifacts/route-catalog/${catalog.catalogVersion}.json`;
  const report = args.get("--report") ?? "docs/data/route-catalog.md";
  const reportText = yield* renderReport(catalog);
  const guideOutput = output.replace(/\.json$/, ".guide.json");
  const guideCatalog = projectGuideLineCatalog(catalog);
  for (const [path, contents] of [
    [output, JSON.stringify(catalog, null, 2) + "\n"],
    [guideOutput, JSON.stringify(guideCatalog) + "\n"],
    [report, reportText],
  ] as const) {
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, contents);
      },
      catch: catalogError("writeFile", path),
    });
  }
  yield* Effect.tryPromise({
    try: () => promisify(execFile)("node_modules/.bin/oxfmt", [output, report]),
    catch: catalogError("format", output),
  });
  return {
    output,
    guideOutput,
    report,
    routes: Object.keys(catalog.routes).length,
    stops: Object.keys(catalog.stops).length,
    networkSha256: catalog.network.sha256,
  };
});
Effect.runPromise(run())
  .then((result) => console.log(JSON.stringify(result)))
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
