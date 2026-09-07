import { createFileRoute } from "@tanstack/solid-router";

import { fetchAsset } from "./-assets.js";
import { ApplicationRuntime } from "../../runtime/application.js";
import { NearbyTransitRequest } from "../../runtime/route-helper-contracts.js";
import {
  methodNotAllowed,
  decodeRequest,
  isJsonRequest,
  nearbyTransitResponse,
  RequestBodyError,
  readBoundedJson,
  responseForRouteHelperError,
  routeHelperErrorResponse,
} from "./-http.js";

export type NearbyTransitExecutor = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
) => Promise<Awaited<ReturnType<typeof ApplicationRuntime.runNearbyTransit>>>;

const runNearbyTransitFromAssets: NearbyTransitExecutor = async (
  networkManifestUrl,
  placesManifestUrl,
  input,
) => {
  return ApplicationRuntime.runNearbyTransit(
    networkManifestUrl,
    placesManifestUrl,
    input,
    fetchAsset,
  );
};

export const handleNearbyTransitRequest = async (
  request: Request,
  execute: NearbyTransitExecutor = runNearbyTransitFromAssets,
) => {
  if (!isJsonRequest(request))
    return routeHelperErrorResponse(
      415,
      "INVALID_REQUEST",
      "Send the request as application/json.",
    );
  try {
    const input = await decodeRequest(NearbyTransitRequest, await readBoundedJson(request));
    const networkManifestUrl = new URL("/artifacts/active.json", request.url).href;
    const placesManifestUrl = new URL("/artifacts/places/active.json", request.url).href;
    return await nearbyTransitResponse(await execute(networkManifestUrl, placesManifestUrl, input));
  } catch (error) {
    if (error instanceof RequestBodyError)
      return routeHelperErrorResponse(400, "INVALID_REQUEST", error.message);
    return responseForRouteHelperError(error);
  }
};

export const Route = createFileRoute("/api/nearby-transit")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("POST"),
      POST: ({ request }) => handleNearbyTransitRequest(request),
    },
  },
});
