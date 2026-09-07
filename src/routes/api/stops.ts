import { createFileRoute } from "@tanstack/solid-router";

import { StopSearchRequest } from "../../runtime/api-contracts.js";
import { fetchAsset } from "./-assets.js";
import { ApplicationRuntime } from "../../runtime/application.js";
import {
  methodNotAllowed,
  coordinateParameters,
  decodeRequest,
  numberParameter,
  errorResponse,
  RequestBodyError,
  responseForError,
  stopResponse,
} from "./-http.js";

export type StopSearchExecutor = (
  manifestUrl: string,
  input: unknown,
) => Promise<Awaited<ReturnType<typeof ApplicationRuntime.runStopSearch>>>;

const runStopSearchFromAssets: StopSearchExecutor = async (manifestUrl, input) => {
  return ApplicationRuntime.runStopSearch(manifestUrl, input, fetchAsset);
};

export const handleStopRequest = async (
  request: Request,
  execute: StopSearchExecutor = runStopSearchFromAssets,
) => {
  try {
    const url = new URL(request.url);
    const coordinate = coordinateParameters(url.searchParams);
    const input = await decodeRequest(StopSearchRequest, {
      ...(url.searchParams.has("q") ? { query: url.searchParams.get("q") ?? "" } : {}),
      ...(coordinate === undefined ? {} : { coordinate }),
      ...(url.searchParams.has("from")
        ? { reachableFromStopId: url.searchParams.get("from") ?? "" }
        : {}),
      ...(url.searchParams.has("date") ? { serviceDate: url.searchParams.get("date") ?? "" } : {}),
      ...(url.searchParams.has("departure")
        ? { departureSeconds: numberParameter(url.searchParams, "departure") }
        : {}),
      limit: numberParameter(url.searchParams, "limit") ?? 8,
    });
    const manifestUrl = new URL("/artifacts/active.json", request.url).href;
    return await stopResponse(await execute(manifestUrl, input));
  } catch (error) {
    if (error instanceof RequestBodyError)
      return errorResponse(400, "INVALID_REQUEST", error.message);
    return responseForError(error);
  }
};

export const Route = createFileRoute("/api/stops")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("GET"),
      GET: ({ request }) => handleStopRequest(request),
    },
  },
});
