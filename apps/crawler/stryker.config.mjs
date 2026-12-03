import { base } from "../../stryker.base.mjs";

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  ...base,
  mutate: ["src/moneyforward/parse.ts", "src/moneyforward/build.ts", "src/ingest-plan.ts"],
  // 64.22 measured on 2026-12-04, less a margin.
  thresholds: { ...base.thresholds, break: 62 },
};
