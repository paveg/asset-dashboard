import { base } from "../../stryker.base.mjs";

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  ...base,
  mutate: [
    "src/domain/*.ts",
    "src/queries/*.ts",
    "src/repositories/save-scrape-result.ts",
    "!src/**/*.test.ts",
  ],
  // 87.40 measured on 2026-12-04, less a margin.
  thresholds: { ...base.thresholds, break: 85 },
};
