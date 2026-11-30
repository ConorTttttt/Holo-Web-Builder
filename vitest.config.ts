import { defineConfig } from "vitest/config";

// Unit tests for shared/, scripts/ and ui/. UI tests that need a DOM opt in with
// `// @vitest-environment jsdom` at the top of the file.
export default defineConfig({
  test: {
    include: ["shared/**/*.test.ts", "scripts/**/*.test.ts", "ui/src/**/*.test.{ts,tsx}"],
    environment: "node",
    testTimeout: 20_000,
    reporters: ["default"],
  },
});
