import { defineConfig } from "vitest/config";

// Repository contract against the real Holochain adapters, launcher and conductor.
export default defineConfig({
  test: {
    include: ["ui/tests/contract/**/*.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
