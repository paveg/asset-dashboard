import { defineConfig } from "vitest/config";

// The end-to-end test: Chromium, the fake MoneyForward and wrangler dev.
export default defineConfig({
  test: {
    include: ["test/e2e/**/*.e2e.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
