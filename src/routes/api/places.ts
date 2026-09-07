import { createFileRoute } from "@tanstack/solid-router";

import { PlaceSearchRequest } from "../../runtime/route-helper-contracts.js";
import { fetchAsset } from "./-assets.js";
import { ApplicationRuntime } from "../../runtime/application.js";
import {
  methodNotAllowed,
  coordinateParameters,
  decodeRequest,
  numberParameter,
  placeSearchResponse,
  RequestBodyError,
  responseForRouteHelperError,
  routeHelperErrorResponse,
} from "./-http.js";

export type PlaceSearchExecutor = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
) => Promise<Awaited<ReturnType<typeof ApplicationRuntime.runPlaceSearch>>>;

const runPlaceSearchFromAssets: PlaceSearchExecutor = async (
  networkManifestUrl,
  placesManifestUrl,
  input,
) => {
  return ApplicationRuntime.runPlaceSearch(
    networkManifestUrl,
    placesManifestUrl,
    input,
    fetchAsset,
  );
};

export const handlePlaceSearchRequest = async (
  request: Request,
  execute: PlaceSearchExecutor = runPlaceSearchFromAssets,
) => {
  try {
    const url = new URL(request.url);
    const text = url.searchParams.get("q") ?? "";
    if (text.length > 80)
      return routeHelperErrorResponse(400, "INVALID_REQUEST", "Search text is too long.");
    const biasCoordinate = coordinateParameters(url.searchParams);
    const input = await decodeRequest(PlaceSearchRequest, {
      text,
      limit: numberParameter(url.searchParams, "limit") ?? 8,
      ...(biasCoordinate === undefined ? {} : { biasCoordinate }),
      ...(url.searchParams.has("artifact")
        ? { artifactVersion: url.searchParams.get("artifact") ?? "" }
        : {}),
    });
    const networkManifestUrl = new URL("/artifacts/active.json", request.url).href;
    const placesManifestUrl = new URL("/artifacts/places/active.json", request.url).href;
    return await placeSearchResponse(await execute(networkManifestUrl, placesManifestUrl, input));
  } catch (error) {
    if (error instanceof RequestBodyError)
      return routeHelperErrorResponse(400, "INVALID_REQUEST", error.message);
    return responseForRouteHelperError(error);
  }
};

export const Route = createFileRoute("/api/places")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("GET"),
      GET: ({ request }) => handlePlaceSearchRequest(request),
    },
  },
});
