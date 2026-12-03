// Shared by each package's stryker.config.mjs. See docs/how-to/mutation-testing.md.
/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export const base = {
  testRunner: "vitest",
  // pnpm keeps plugins out of core's node_modules, so Stryker can't find them by itself.
  plugins: ["@stryker-mutator/vitest-runner"],
  // Stryker rewrites tsconfig.json through the TypeScript JS API, which TypeScript 7 no
  // longer ships. Vitest doesn't need the file, so it stays out of the sandbox.
  ignorePatterns: ["tsconfig*.json"],
  // A mutant's tests can span many test files, and each file starts its own
  // Workers isolate and applies the D1 migrations, time the default timeout
  // leaves out. It then marks mutants that change nothing as timed out, which
  // counts them as caught.
  timeoutMS: 60_000,
  reporters: ["clear-text", "html", "json", "progress"],
  clearTextReporter: { reportMutants: false, reportTests: false },
  incremental: true,
  thresholds: { high: 80, low: 60, break: null },
};
