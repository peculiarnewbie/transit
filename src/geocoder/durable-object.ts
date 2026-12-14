import { DurableObject } from "cloudflare:workers";
import { Effect, Schema } from "effect";

import { GeocodeQuery, GeocoderError, type GeocoderHealth } from "./contracts.js";
import tachyonWasmModule from "./tachyon_wasm.wasm";
import { type LoadedShardSummary, TachyonWasmEngine } from "./wasm-engine.js";

const SHARD_ASSET_URL = "https://assets.local/artifacts/geocoder/jabodetabek.idx";

interface WarmGeocoderState {
  readonly engine: TachyonWasmEngine;
  readonly summary: LoadedShardSummary;
}

export class JabodetabekGeocoder extends DurableObject<Env> {
  private warmPromise: Promise<WarmGeocoderState> | undefined;

  private ensureWarm(): Promise<WarmGeocoderState> {
    if (this.warmPromise === undefined) {
      const assets = this.env.ASSETS;
      this.warmPromise = Effect.runPromise(
        Effect.gen(function* () {
          const engine = yield* TachyonWasmEngine.instantiate(tachyonWasmModule);
          const response = yield* Effect.tryPromise({
            try: () => assets.fetch(new Request(SHARD_ASSET_URL)),
            catch: (cause) =>
              new GeocoderError({
                operation: "fetchShardAsset",
                message: `Failed to fetch Jabodetabek shard from ASSETS: ${String(cause)}`,
                cause,
              }),
          });
          const summary = yield* engine.loadFromResponse(response);
          return { engine, summary };
        }),
      ).catch((error) => {
        this.warmPromise = undefined;
        throw error;
      });
    }
    return this.warmPromise;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    try {
      const { engine, summary } = await this.ensureWarm();

      if (url.pathname === "/health") {
        const health: GeocoderHealth = {
          status: "ready",
          shard: summary.meta,
          shardBytes: summary.shardBytes,
          wasmMemoryBytes: summary.wasmMemoryBytes,
          loadMs: summary.loadMs,
        };
        return Response.json(health, { headers: { "cache-control": "no-store" } });
      }

      if (url.pathname === "/search") {
        const rawLat = url.searchParams.get("lat");
        const rawLng = url.searchParams.get("lng");
        const rawLimit = url.searchParams.get("limit");
        const input = {
          q: (url.searchParams.get("q") ?? "").trim(),
          ...(rawLat !== null ? { lat: Number(rawLat) } : {}),
          ...(rawLng !== null ? { lng: Number(rawLng) } : {}),
          ...(rawLimit !== null ? { limit: Number(rawLimit) } : {}),
        };
        const decoded = await Effect.runPromise(Schema.decodeUnknownEffect(GeocodeQuery)(input));
        const result = await Effect.runPromise(engine.search(decoded));
        return Response.json(result, {
          headers: {
            "cache-control": "public, max-age=300, stale-while-revalidate=600",
          },
        });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Geocoder error";
      return Response.json(
        { error: { code: "GEOCODER_ERROR", message } },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
  }
}
