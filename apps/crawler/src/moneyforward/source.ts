import { homedir } from "node:os";
import path from "node:path";
import * as v from "valibot";
import type { Source } from "../source.ts";
import { capturePages, type Origins } from "./browser.ts";
import { buildScrapeResult } from "./build.ts";

const DEFAULT_STATE_PATH = path.join(
  homedir(),
  "Library",
  "Application Support",
  "asset-dashboard",
  "moneyforward-state.json",
);

export const MONEYFORWARD: Origins = {
  me: "https://moneyforward.com",
  id: "https://id.moneyforward.com",
};

const nonEmpty = v.pipe(v.string(), v.minLength(1));
// Only a test sets these, to point the crawler at the fake MoneyForward on
// this machine, so only an http://localhost origin is taken: no setting
// sends the login anywhere else.
const localOrigin = v.pipe(
  v.string(),
  v.url(),
  v.check((value) => /^http:\/\/localhost(:\d+)?\/?$/.test(value), "must be http://localhost"),
  v.transform((value) => new URL(value).origin),
);

const envSchema = v.pipe(
  v.object({
    MF_EMAIL: nonEmpty,
    MF_PASSWORD: nonEmpty,
    MF_TOTP: v.optional(v.pipe(v.string(), v.regex(/^\d{6}$/))),
    MF_STATE_PATH: v.optional(nonEmpty, DEFAULT_STATE_PATH),
    // A directory to keep the raw pages in, for fixing the parsers against
    // the real markup. The pages hold the user's finances, so only the user
    // may read them.
    MF_SAVE_HTML: v.optional(nonEmpty),
    MF_ME_ORIGIN: v.optional(localOrigin),
    MF_ID_ORIGIN: v.optional(localOrigin),
  }),
  v.check(
    (env) => (env.MF_ME_ORIGIN === undefined) === (env.MF_ID_ORIGIN === undefined),
    "MF_ME_ORIGIN and MF_ID_ORIGIN are set together",
  ),
  v.transform(({ MF_ME_ORIGIN, MF_ID_ORIGIN, ...env }) => ({
    ...env,
    origins: MF_ME_ORIGIN && MF_ID_ORIGIN ? { me: MF_ME_ORIGIN, id: MF_ID_ORIGIN } : MONEYFORWARD,
  })),
);

// A failed check reports which variable is wrong, never its value.
export function readSettings(variables: Record<string, string | undefined>) {
  const parsed = v.safeParse(envSchema, variables);
  if (!parsed.success) {
    const names = parsed.issues.map((issue) => v.getDotPath(issue) ?? "MF_ME_ORIGIN, MF_ID_ORIGIN");
    throw new Error(`missing or invalid: ${[...new Set(names)].join(", ")}`);
  }
  return parsed.output;
}

export function moneyforwardSource(options: { months: number; headed: boolean }): Source {
  const settings = readSettings(process.env);

  return {
    name: "moneyforward",
    async fetch() {
      const fetchedAt = new Date().toISOString();
      const pages = await capturePages({
        ...options,
        statePath: settings.MF_STATE_PATH,
        credentials: {
          email: settings.MF_EMAIL,
          password: settings.MF_PASSWORD,
          totp: settings.MF_TOTP,
        },
        savePagesTo: settings.MF_SAVE_HTML,
        origins: settings.origins,
      });
      const { result, skipped } = buildScrapeResult(pages, fetchedAt);
      console.log(JSON.stringify({ event: "skipped", source: "moneyforward", ...skipped }));
      return result;
    },
  };
}
