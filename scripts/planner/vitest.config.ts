import { defineConfig } from "vitest/config";

// This is a local, data-only check. No dev server, Cloudflare bindings or
// geocoding service is needed to evaluate the worker's journey search.
export default defineConfig({
  test: {
    include: ["src/planner/*.integration.test.ts"],
    maxWorkers: 2,
    testTimeout: 20_000,
    reporters: ["verbose"],
  },
});
