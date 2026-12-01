import { defineConfig } from "vitest/config";

// Architecture-gate feasibility against the real M4 launcher and pinned conductor.
export default defineConfig({
  test: {
    include: ["experiments/m5-publishing-feasibility/**/*.test.ts"],
    environment: "node",
    testTimeout: 600_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
