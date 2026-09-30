import { Context, Effect, Layer, Schema } from "effect";
import { Catalog } from "./schema.js";
import { CatalogError, catalogError } from "./errors.js";

export interface NetworkExpectation {
  readonly artifact: string;
  readonly sha256: string;
  readonly generatedAt: string;
  readonly routeIds: ReadonlyArray<string>;
}

export const decodeCatalog = Effect.fn("RouteCatalog.decode")(function* (
  input: unknown,
  expected: NetworkExpectation,
) {
  const catalog = yield* Schema.decodeUnknownEffect(Catalog)(input).pipe(
    Effect.mapError(catalogError("decode", expected.artifact)),
  );
  const fail = (context: string, reason: string) =>
    new CatalogError({ operation: "validate", context, reason });
  if (
    catalog.network.artifact !== expected.artifact ||
    catalog.network.sha256 !== expected.sha256 ||
    catalog.network.generatedAt !== expected.generatedAt
  )
    return yield* fail(expected.artifact, "Catalog/network version mismatch");
  const actualIds = Object.keys(catalog.routes).sort();
  if (JSON.stringify(actualIds) !== JSON.stringify([...expected.routeIds].sort()))
    return yield* fail(expected.artifact, "Catalog/network route coverage mismatch");
  if (
    catalog.audit.compiledRouteCount !== actualIds.length ||
    catalog.audit.rawRouteCount !== actualIds.length ||
    catalog.audit.rawStopCount !== Object.keys(catalog.stops).length
  )
    return yield* fail("audit", "Count mismatch");
  const checkRefs = Effect.fn("RouteCatalog.checkEvidence")(function* (
    refs: ReadonlyArray<string>,
    context: string,
  ) {
    for (const ref of refs)
      if (!catalog.evidence[ref]) return yield* fail(context, `Unknown evidence: ${ref}`);
  });
  for (const [id, stop] of Object.entries(catalog.stops)) {
    if (
      id !== stop.id ||
      id !== `gtfs:transjakarta:stop:${stop.rawId}` ||
      (stop.parentId && !catalog.stops[stop.parentId])
    )
      return yield* fail(id, "Invalid stop identity/parent");
    if (
      stop.enclosedBrt !==
      (stop.kind === "unknown" ? null : stop.kind === "halte" || stop.kind === "platform")
    )
      return yield* fail(id, "Stop enclosure contradicts classification");
    yield* checkRefs(stop.evidence, id);
  }
  for (const [id, route] of Object.entries(catalog.routes)) {
    if (id !== route.id || id !== `gtfs:transjakarta:route:${route.identity.rawId}`)
      return yield* fail(id, "Invalid route identity");
    for (const refs of Object.values(route.provenance)) yield* checkRefs(refs, id);
    const i = route.infrastructure;
    if (new Set(i.stopIds).size !== i.stopIds.length || i.totalStops !== i.stopIds.length)
      return yield* fail(id, "Invalid stop coverage");
    const counts = { halte: 0, platform: 0, roadside: 0, unknown: 0 };
    for (const stopId of i.stopIds) {
      const stop = catalog.stops[stopId];
      if (!stop) return yield* fail(id, `Missing stop: ${stopId}`);
      counts[stop.kind]++;
    }
    if (
      (["halte", "platform", "roadside", "unknown"] as const).some(
        (key) => i[key] !== counts[key],
      ) ||
      i.enclosedCount !== counts.halte + counts.platform
    )
      return yield* fail(id, "Infrastructure counts contradict stop classifications");
    const share = (count: number) => (i.totalStops ? count / i.totalStops : 0);
    if (
      i.enclosedShare !== share(i.enclosedCount) ||
      i.roadsideShare !== share(i.roadside) ||
      i.unknownShare !== share(i.unknown)
    )
      return yield* fail(id, "Invalid infrastructure shares");
    const position =
      i.unknown || !i.totalStops
        ? "indeterminate"
        : i.enclosedCount === i.totalStops
          ? "entirely"
          : i.enclosedCount === 0
            ? "outside"
            : "partly";
    if (i.networkPosition !== position) return yield* fail(id, "Invalid network position");
    if (
      route.operating.windows.some(
        (w) =>
          w.endSeconds <= w.startSeconds ||
          !route.operating.calendars.some((c) => c.serviceId === w.serviceId),
      )
    )
      return yield* fail(id, "Invalid operating window/service");
  }
  return catalog;
});

export class CatalogSource extends Context.Service<
  CatalogSource,
  {
    readonly read: () => Effect.Effect<unknown, CatalogError>;
  }
>()("RouteCatalog.Source") {}

export class RouteCatalog extends Context.Service<
  RouteCatalog,
  {
    readonly get: () => Effect.Effect<Catalog>;
  }
>()("RouteCatalog.Service") {}

export const catalogLayer = (expected: NetworkExpectation) =>
  Layer.effect(
    RouteCatalog,
    Effect.gen(function* () {
      const source = yield* CatalogSource;
      const catalog = yield* decodeCatalog(yield* source.read(), expected);
      return RouteCatalog.of({
        get: Effect.fn("RouteCatalog.get")(() => Effect.succeed(catalog)),
      });
    }),
  );
