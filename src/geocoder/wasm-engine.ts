import { Effect, Schema } from "effect";

import { GeocodeHit, type GeocodeQuery, GeocoderError, GeocoderShardMeta } from "./contracts.js";

interface TachyonWasmExports {
  readonly memory: WebAssembly.Memory;
  readonly alloc: (len: number) => number;
  readonly dealloc: (ptr: number, len: number) => void;
  readonly begin_shard: (byteLen: number) => number;
  readonly finish_shard: () => number;
  readonly search_json: (
    qPtr: number,
    qLen: number,
    lng: number,
    lat: number,
    hasBias: number,
    limit: number,
  ) => number;
  readonly last_out_ptr: () => number;
  readonly last_out_len: () => number;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export interface LoadedShardSummary {
  readonly meta: GeocoderShardMeta;
  readonly shardBytes: number;
  readonly wasmMemoryBytes: number;
  readonly loadMs: number;
}

const readLastOut = (exports: TachyonWasmExports): string => {
  const ptr = exports.last_out_ptr();
  const len = exports.last_out_len();
  return decoder.decode(new Uint8Array(exports.memory.buffer, ptr, len));
};

export class TachyonWasmEngine {
  private readonly exports: TachyonWasmExports;
  private summary: LoadedShardSummary | undefined;

  private constructor(exports: TachyonWasmExports) {
    this.exports = exports;
  }

  static readonly instantiate = Effect.fn("Geocoder.instantiate")(function* (
    wasmModule: WebAssembly.Module,
  ) {
    const instance = yield* Effect.tryPromise({
      try: () => WebAssembly.instantiate(wasmModule, {}),
      catch: (cause) =>
        new GeocoderError({
          operation: "instantiate",
          message: "Failed to instantiate Tachyon WASM module",
          cause,
        }),
    });
    return new TachyonWasmEngine(instance.exports as unknown as TachyonWasmExports);
  });

  readonly loadFromResponse = Effect.fn("Geocoder.loadFromResponse")(function* (
    this: TachyonWasmEngine,
    response: Response,
  ) {
    if (!response.ok || response.body === null) {
      return yield* new GeocoderError({
        operation: "loadFromResponse",
        message: `Failed to fetch geocoder shard: HTTP ${response.status}`,
      });
    }

    const declaredLength = Number(response.headers.get("content-length") ?? "0");
    const t0 = performance.now();

    if (Number.isInteger(declaredLength) && declaredLength > 0) {
      // Zero-copy streaming directly into 8-byte-aligned WASM linear memory.
      const basePtr = this.exports.begin_shard(declaredLength);
      const reader = response.body.getReader();
      let offset = 0;

      while (true) {
        const chunk = yield* Effect.tryPromise({
          try: () => reader.read(),
          catch: (cause) =>
            new GeocoderError({
              operation: "loadFromResponse",
              message: "Failed while streaming geocoder shard",
              cause,
            }),
        });
        if (chunk.done) break;
        const bytes = chunk.value;
        if (offset + bytes.byteLength > declaredLength) {
          return yield* new GeocoderError({
            operation: "loadFromResponse",
            message: "Geocoder shard stream exceeded declared content-length",
          });
        }
        new Uint8Array(this.exports.memory.buffer, basePtr + offset, bytes.byteLength).set(bytes);
        offset += bytes.byteLength;
      }

      if (offset !== declaredLength) {
        return yield* new GeocoderError({
          operation: "loadFromResponse",
          message: `Geocoder shard truncated (${offset} of ${declaredLength} bytes)`,
        });
      }
    } else {
      const buffer = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (cause) =>
          new GeocoderError({
            operation: "loadFromResponse",
            message: "Failed to read geocoder shard bytes",
            cause,
          }),
      });
      const bytes = new Uint8Array(buffer);
      const basePtr = this.exports.begin_shard(bytes.byteLength);
      new Uint8Array(this.exports.memory.buffer, basePtr, bytes.byteLength).set(bytes);
    }

    const rc = this.exports.finish_shard();
    const out = readLastOut(this.exports);
    if (rc !== 0) {
      return yield* new GeocoderError({
        operation: "finishShard",
        message: out || `finish_shard failed with code ${rc}`,
      });
    }

    const meta = yield* Schema.decodeUnknownEffect(GeocoderShardMeta)(JSON.parse(out)).pipe(
      Effect.mapError(
        (cause) =>
          new GeocoderError({
            operation: "decodeMeta",
            message: "Failed to decode Tachyon shard metadata",
            cause,
          }),
      ),
    );

    const summary: LoadedShardSummary = {
      meta,
      shardBytes: declaredLength > 0 ? declaredLength : this.exports.memory.buffer.byteLength,
      wasmMemoryBytes: this.exports.memory.buffer.byteLength,
      loadMs: Math.round((performance.now() - t0) * 100) / 100,
    };
    this.summary = summary;
    return summary;
  });

  readonly loadedSummary = (): LoadedShardSummary | undefined => this.summary;

  readonly search = Effect.fn("Geocoder.search")(function* (
    this: TachyonWasmEngine,
    query: GeocodeQuery,
  ) {
    const qBytes = encoder.encode(query.q);
    const qPtr = this.exports.alloc(qBytes.byteLength);
    try {
      new Uint8Array(this.exports.memory.buffer, qPtr, qBytes.byteLength).set(qBytes);
      const hasBias = query.lat !== undefined && query.lng !== undefined ? 1 : 0;
      const t0 = performance.now();
      const rc = this.exports.search_json(
        qPtr,
        qBytes.byteLength,
        query.lng ?? 0,
        query.lat ?? 0,
        hasBias,
        query.limit ?? 8,
      );
      const tookMs = Math.round((performance.now() - t0) * 100) / 100;
      const out = readLastOut(this.exports);
      if (rc !== 0) {
        return yield* new GeocoderError({
          operation: "search",
          message: out || `search_json failed with code ${rc}`,
        });
      }
      const hits = yield* Schema.decodeUnknownEffect(Schema.Array(GeocodeHit))(
        JSON.parse(out),
      ).pipe(
        Effect.mapError(
          (cause) =>
            new GeocoderError({
              operation: "decodeHits",
              message: "Failed to decode Tachyon search hits",
              cause,
            }),
        ),
      );
      return { query: query.q, tookMs, hits };
    } finally {
      this.exports.dealloc(qPtr, qBytes.byteLength);
    }
  });
}
