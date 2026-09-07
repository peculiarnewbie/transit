import { createFileRoute } from "@tanstack/solid-router";

import { fetchAsset } from "./-assets.js";
import { ApplicationRuntime } from "../../runtime/application.js";
import { RouteGuideRequest } from "../../runtime/route-helper-contracts.js";
import {
  methodNotAllowed,
  decodeRequest,
  isJsonRequest,
  readBoundedJson,
  RequestBodyError,
  responseForRouteHelperError,
  routeGuideResponse,
  routeHelperErrorResponse,
} from "./-http.js";

export type RouteGuideExecutor = (
  networkManifestUrl: string,
  placesManifestUrl: string,
  input: unknown,
) => Promise<Awaited<ReturnType<typeof ApplicationRuntime.runRouteGuide>>>;

const runRouteGuideFromAssets: RouteGuideExecutor = async (
  networkManifestUrl,
  placesManifestUrl,
  input,
) => {
  return ApplicationRuntime.runRouteGuide(networkManifestUrl, placesManifestUrl, input, fetchAsset);
};

export const handleRouteGuideRequest = async (
  request: Request,
  execute: RouteGuideExecutor = runRouteGuideFromAssets,
) => {
  if (!isJsonRequest(request))
    return routeHelperErrorResponse(
      415,
      "INVALID_REQUEST",
      "Send the request as application/json.",
    );
  try {
    const input = await decodeRequest(RouteGuideRequest, await readBoundedJson(request, 65_536));
    const networkManifestUrl = new URL("/artifacts/active.json", request.url).href;
    const placesManifestUrl = new URL("/artifacts/places/active.json", request.url).href;
    return await routeGuideResponse(await execute(networkManifestUrl, placesManifestUrl, input));
  } catch (error) {
    if (error instanceof RequestBodyError)
      return routeHelperErrorResponse(400, "INVALID_REQUEST", error.message);
    return responseForRouteHelperError(error);
  }
};

export const Route = createFileRoute("/api/route-guide")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("POST"),
      POST: ({ request }) => handleRouteGuideRequest(request),
    },
  },
});
