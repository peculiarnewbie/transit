import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: join(tmpdir(), "transit-route-catalog-vitest"),
  test: { include: ["src/import/route-catalog/**/*.test.ts"] },
});
