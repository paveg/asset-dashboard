import { homedir } from "node:os";
import path from "node:path";
import * as v from "valibot";
import type { Source } from "../source.ts";
import { capturePages } from "./browser.ts";
import { buildScrapeResult } from "./build.ts";

const DEFAULT_STATE_PATH = path.join(
  homedir(),
  "Library",
  "Application Support",
  "asset-dashboard",
  "moneyforward-state.json",
);

const nonEmpty = v.pipe(v.string(), v.minLength(1));
const envSchema = v.object({
  MF_EMAIL: nonEmpty,
  MF_PASSWORD: nonEmpty,
  MF_TOTP: v.optional(v.pipe(v.string(), v.regex(/^\d{6}$/))),
  MF_STATE_PATH: v.optional(nonEmpty, DEFAULT_STATE_PATH),
});

export function moneyforwardSource(options: { months: number; headed: boolean }): Source {
  // A failed check reports which variable is wrong, never its value.
  const parsed = v.safeParse(envSchema, process.env);
  if (!parsed.success) {
    const names = parsed.issues.map((issue) => v.getDotPath(issue) ?? "env");
    throw new Error(`missing or invalid: ${[...new Set(names)].join(", ")}`);
  }
  const env = parsed.output;

  return {
    name: "moneyforward",
    async fetch() {
      const fetchedAt = new Date().toISOString();
      const pages = await capturePages({
        ...options,
        statePath: env.MF_STATE_PATH,
        credentials: { email: env.MF_EMAIL, password: env.MF_PASSWORD, totp: env.MF_TOTP },
      });
      const { result, skipped } = buildScrapeResult(pages, fetchedAt);
      console.log(JSON.stringify({ event: "skipped", source: "moneyforward", ...skipped }));
      return result;
    },
  };
}
