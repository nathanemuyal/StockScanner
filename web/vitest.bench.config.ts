/// <reference types="vitest" />
// Heavy scan benchmark (npm run bench:scan): kept out of the normal `npm test` run.
import { defineConfig } from "vite";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/benchmark/**/*.bench.ts"],
    testTimeout: 3_600_000,
    fileParallelism: false,
  },
});
