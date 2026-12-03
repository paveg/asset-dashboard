import { base } from "../../stryker.base.mjs";

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  ...base,
  mutate: ["src/client/*.ts", "!src/client/*.test.ts"],
  // 74.57 measured on 2026-12-04, less a margin.
  thresholds: { ...base.thresholds, break: 72 },
};
