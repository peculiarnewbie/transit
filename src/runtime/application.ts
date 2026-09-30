import { Context, Data, Effect, Exit, Layer, ManagedRuntime, Schema, ScopedCache } from "effect";

import { NetworkSnapshot } from "../domain/transit/index.js";
import { Router, RoutingIndex } from "../routing/index.js";
import { ArtifactStore, type LayerOptions } from "./artifact-store.js";
import { GuideResultCache } from "./guide-result-cache.js";
import { PlaceArtifactStore } from "./place-artifact-store.js";
import { RouteHelperQuery } from "./route-helper-query.js";
import { RouteQuery } from "./route-query.js";

const layerFromArtifacts = <E>(artifactLayer: Layer.Layer<ArtifactStore.Service, E>) => {
  const indexLayer = Layer.effect(
    RoutingIndex.Service,
    Effect.gen(function* () {
      const artifacts = yield* ArtifactStore.Service;
      const encodedSnapshot = yield* Schema.encodeUnknownEffect(NetworkSnapshot)(
        artifacts.snapshot,
      );
      return yield* RoutingIndex.make(encodedSnapshot);
    }),
  );
  const routerLayer = Layer.effect(Router.Service, Router.make).pipe(Layer.provide(indexLayer));
  const routingServices = Layer.merge(indexLayer, routerLayer);
  return RouteQuery.layer.pipe(Layer.provide(routingServices), Layer.provide(artifactLayer));
};

export const layer = (defaultManifestUrl: string) =>
  layerFromArtifacts(ArtifactStore.layerConfig(defaultManifestUrl));

export const layerWith = (options: LayerOptions) =>
  layerFromArtifacts(ArtifactStore.layer(options));

export interface HelperLayerOptions {
  readonly networkManifestUrl: string;
  readonly placesManifestUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly allowFixturePlaces?: boolean;
  readonly guideCache?: GuideResultCache.Options;
}

const helperServicesLayer = (options: HelperLayerOptions) => {
  const networkLayer = ArtifactStore.layer({
    manifestUrl: options.networkManifestUrl,
    fetch: options.fetch,
  });
  const placesLayer = options.allowFixturePlaces
    ? PlaceArtifactStore.layerAllowingFixtures({
        manifestUrl: options.placesManifestUrl,
        fetch: options.fetch,
      })
    : PlaceArtifactStore.layer({
        manifestUrl: options.placesManifestUrl,
        fetch: options.fetch,
      });
  const artifacts = Layer.merge(networkLayer, placesLayer);
  const helperLayer = Layer.unwrap(RouteHelperQuery.composeHelperLayers(options.guideCache)).pipe(
    Layer.provide(artifacts),
  );
  return helperLayer;
};

export const helperLayerWith = (options: HelperLayerOptions) => helperServicesLayer(options);

class NetworkKey extends Data.Class<{
  readonly manifestUrl: string;
  readonly fetch: typeof globalThis.fetch;
}> {}

class HelperKey extends Data.Class<{
  readonly networkManifestUrl: string;
  readonly placesManifestUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly allowFixturePlaces: boolean;
  readonly guideCache: GuideResultCache.Options | undefined;
}> {}

const makePool = Effect.gen(function* () {
  // Each entry owns its layer scope. Keys include every artifact source and
  // loader policy; failed acquisition is never retained for later requests.
  const networks = yield* ScopedCache.makeWith({
    capacity: 2,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "10 minutes" : 0),
    lookup: (options: NetworkKey) => Layer.build(layerWith(options)),
  });
  const helpers = yield* ScopedCache.makeWith({
    capacity: 2,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "10 minutes" : 0),
    lookup: (options: HelperKey) =>
      Layer.build(
        helperLayerWith({
          ...options,
          ...(options.guideCache === undefined ? {} : { guideCache: options.guideCache }),
        }),
      ),
  });
  return {
    routeQuery: Effect.fn("ApplicationRuntime.routeQuery")(function* (
      options: Pick<LayerOptions, "manifestUrl" | "fetch">,
    ) {
      const context = yield* ScopedCache.get(
        networks,
        new NetworkKey({
          manifestUrl: options.manifestUrl,
          fetch: options.fetch ?? globalThis.fetch,
        }),
      );
      return Context.get(context, RouteQuery.Service);
    }),
    helperQuery: Effect.fn("ApplicationRuntime.helperQuery")(function* (
      options: HelperLayerOptions,
    ) {
      const context = yield* ScopedCache.get(
        helpers,
        new HelperKey({
          networkManifestUrl: options.networkManifestUrl,
          placesManifestUrl: options.placesManifestUrl,
          fetch: options.fetch ?? globalThis.fetch,
          allowFixturePlaces: options.allowFixturePlaces ?? false,
          guideCache: options.guideCache,
        }),
      );
      return Context.get(context, RouteHelperQuery.Service);
    }),
  };
});

export class RuntimePool extends Context.Service<RuntimePool, Effect.Success<typeof makePool>>()(
  "@transit/RuntimePool",
) {}

export const makeRuntime = () => ManagedRuntime.make(Layer.effect(RuntimePool, makePool));

// Only immutable artifact services are shared. No request or user state is kept.
const sharedRuntime = makeRuntime();

export const runJourneys = (
  manifestUrl: string,
  input: unknown,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.routeQuery({ manifestUrl, fetch: fetcher });
      return yield* query.journeys(input);
    }),
  );

export const runStopSearch = (
  manifestUrl: string,
  input: unknown,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.routeQuery({ manifestUrl, fetch: fetcher });
      return yield* query.searchStops(input);
    }),
  );

/**
 * On Workers, guide results are also shared across isolates in a data centre
 * through the Cache API. Elsewhere (tests, Node) only the in-memory tier runs.
 */
const workerGuideCache: GuideResultCache.Options | undefined =
  typeof caches === "undefined"
    ? undefined
    : {
        ...GuideResultCache.defaultOptions,
        // DOM typings lack the Workers-specific default cache.
        shared: (caches as unknown as { readonly default: GuideResultCache.SharedResponseCache })
          .default,
      };

// Stable per origin: helper pool keys compare options by reference.
const guideCacheOptionsByOrigin = new Map<string, GuideResultCache.Options>();
const guideCacheOptionsFor = (networkManifestUrl: string): GuideResultCache.Options | undefined => {
  if (workerGuideCache === undefined) return undefined;
  const origin = new URL(networkManifestUrl).origin;
  let options = guideCacheOptionsByOrigin.get(origin);
  if (options === undefined) {
    options = { ...workerGuideCache, sharedKeyOrigin: origin };
    guideCacheOptionsByOrigin.set(origin, options);
  }
  return options;
};

const defaultHelperOptions = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  fetcher: typeof globalThis.fetch,
): HelperLayerOptions => {
  const guideCache = guideCacheOptionsFor(networkManifestUrl);
  return {
    networkManifestUrl,
    placesManifestUrl,
    fetch: fetcher,
    ...(guideCache === undefined ? {} : { guideCache }),
  };
};

export const runPlaceSearch = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.helperQuery(
        defaultHelperOptions(networkManifestUrl, placesManifestUrl, fetcher),
      );
      return yield* query.searchPlaces(input);
    }),
  );

export const runNearbyTransit = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.helperQuery(
        defaultHelperOptions(networkManifestUrl, placesManifestUrl, fetcher),
      );
      return yield* query.nearbyTransit(input);
    }),
  );

export const runRouteGuide = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.helperQuery(
        defaultHelperOptions(networkManifestUrl, placesManifestUrl, fetcher),
      );
      return yield* query.guide(input);
    }),
  );

export const runArtifactVersions = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
) =>
  sharedRuntime.runPromise(
    Effect.gen(function* () {
      const pool = yield* RuntimePool;
      const query = yield* pool.helperQuery(
        defaultHelperOptions(networkManifestUrl, placesManifestUrl, fetcher),
      );
      return yield* query.versions();
    }),
  );

export * as ApplicationRuntime from "./application.js";
