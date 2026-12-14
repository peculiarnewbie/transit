import handler from "@tanstack/solid-start/server-entry";

export { JabodetabekGeocoder } from "./geocoder/durable-object.js";

export default {
  fetch: handler.fetch,
};
