import { createFileRoute } from "@tanstack/solid-router";

import { GeocodeQuery } from "../../geocoder/contracts.js";
import {
  coordinateParameters,
  decodeRequest,
  errorResponse,
  methodNotAllowed,
  numberParameter,
  RequestBodyError,
} from "./-http.js";

const GEOCODER_DO_NAME = "jabodetabek-v1";

const buildCacheRequest = (
  origin: string,
  q: string,
  lat: number | undefined,
  lng: number | undefined,
  limit: number,
): Request => {
  const url = new URL("/api/geocode", origin);
  url.searchParams.set("q", q.trim().toLowerCase());
  if (lat !== undefined && lng !== undefined) {
    // Round bias coordinates to ~110 m so nearby commuters share cache entries.
    url.searchParams.set("lat", lat.toFixed(3));
    url.searchParams.set("lng", lng.toFixed(3));
  }
  url.searchParams.set("limit", String(limit));
  return new Request(url.href, { method: "GET" });
};

const withCacheHeader = (response: Response, status: "HIT" | "MISS" | "BYPASS"): Response => {
  const next = new Response(response.body, response);
  next.headers.set("x-geocode-cache", status);
  return next;
};

export const handleGeocodeRequest = async (request: Request): Promise<Response> => {
  try {
    const url = new URL(request.url);
    const { env } = await import("cloudflare:workers");
    const stub = env.GEOCODER.get(env.GEOCODER.idFromName(GEOCODER_DO_NAME), {
      locationHint: "apac",
    });

    if (url.searchParams.get("health") === "1") {
      const response = await stub.fetch("https://geocoder.internal/health");
      return withCacheHeader(response, "BYPASS");
    }

    const q = (url.searchParams.get("q") ?? "").trim();
    const biasCoordinate = coordinateParameters(url.searchParams);
    const limit = numberParameter(url.searchParams, "limit") ?? 8;
    const input = await decodeRequest(GeocodeQuery, {
      q,
      limit,
      ...(biasCoordinate === undefined
        ? {}
        : { lat: biasCoordinate.latitude, lng: biasCoordinate.longitude }),
    });

    const cache =
      typeof caches !== "undefined" && "default" in caches
        ? (caches as CacheStorage & { readonly default: Cache }).default
        : undefined;
    const cacheKey = buildCacheRequest(url.origin, input.q, input.lat, input.lng, input.limit ?? 8);

    if (cache !== undefined) {
      const cached = await cache.match(cacheKey);
      if (cached !== undefined) {
        return withCacheHeader(cached, "HIT");
      }
    }

    const doUrl = new URL("https://geocoder.internal/search");
    doUrl.searchParams.set("q", input.q);
    if (input.lat !== undefined && input.lng !== undefined) {
      doUrl.searchParams.set("lat", String(input.lat));
      doUrl.searchParams.set("lng", String(input.lng));
    }
    doUrl.searchParams.set("limit", String(input.limit ?? 8));

    const response = await stub.fetch(doUrl.href);
    if (response.ok && cache !== undefined) {
      await cache.put(cacheKey, response.clone());
    }
    return withCacheHeader(response, "MISS");
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return errorResponse(400, "INVALID_REQUEST", error.message);
    }
    return errorResponse(503, "SERVICE_UNAVAILABLE", "Geocoding is temporarily unavailable.");
  }
};

export const Route = createFileRoute("/api/geocode")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("GET"),
      GET: ({ request }) => handleGeocodeRequest(request),
    },
  },
});
