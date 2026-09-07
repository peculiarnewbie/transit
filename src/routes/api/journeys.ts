import { createFileRoute } from "@tanstack/solid-router";

import { fetchAsset } from "./-assets.js";
import { ApplicationRuntime } from "../../runtime/application.js";
import { JourneyRequest } from "../../runtime/api-contracts.js";
import {
  methodNotAllowed,
  decodeRequest,
  isJsonRequest,
  errorResponse,
  journeyResponse,
  readBoundedJson,
  RequestBodyError,
  responseForError,
} from "./-http.js";

export type JourneyExecutor = (
  manifestUrl: string,
  input: unknown,
) => Promise<Awaited<ReturnType<typeof ApplicationRuntime.runJourneys>>>;

const runJourneysFromAssets: JourneyExecutor = async (manifestUrl, input) => {
  return ApplicationRuntime.runJourneys(manifestUrl, input, fetchAsset);
};

export const handleJourneyRequest = async (
  request: Request,
  execute: JourneyExecutor = runJourneysFromAssets,
) => {
  if (!isJsonRequest(request))
    return errorResponse(415, "INVALID_REQUEST", "Send the request as application/json.");
  try {
    const input = await decodeRequest(JourneyRequest, await readBoundedJson(request));
    const manifestUrl = new URL("/artifacts/active.json", request.url).href;
    return await journeyResponse(await execute(manifestUrl, input));
  } catch (error) {
    if (error instanceof RequestBodyError)
      return errorResponse(400, "INVALID_REQUEST", error.message);
    return responseForError(error);
  }
};

export const Route = createFileRoute("/api/journeys")({
  server: {
    handlers: {
      ANY: () => methodNotAllowed("POST"),
      POST: ({ request }) => handleJourneyRequest(request),
    },
  },
});
