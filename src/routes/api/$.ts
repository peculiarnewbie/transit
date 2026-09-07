import { createFileRoute } from "@tanstack/solid-router";

import { errorResponse } from "./-http.js";

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      ANY: () => errorResponse(404, "NOT_FOUND", "This API endpoint does not exist."),
    },
  },
});
