import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Several suites intentionally mutate CLOUDFLARE_* / data-dir env vars.
    // Running test files in parallel makes those mutations race, so keep the
    // files sequential while Vitest still parallelises tests inside a file.
    fileParallelism: false,
  },
});
