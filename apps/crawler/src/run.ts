import { parseArgs } from "node:util";
import { scrapeResultSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { fixtureSource } from "./fixture-source.ts";
import { splitByMonth, summarize } from "./ingest-plan.ts";
import { moneyforwardSource } from "./moneyforward/source.ts";
import { redact } from "./redact.ts";
import type { Source } from "./source.ts";

// Usage: run.ts --source <fixture|moneyforward> [--dry-run] [--months N] [--headed]
// --months is how many MoneyForward cash flow periods to read, newest first.

const SECRET_VARIABLES = [
  "MF_EMAIL",
  "MF_PASSWORD",
  "MF_TOTP",
  "CF_ACCESS_CLIENT_ID",
  "CF_ACCESS_CLIENT_SECRET",
];

try {
  await main();
} catch (error) {
  const secrets = SECRET_VARIABLES.map((name) => process.env[name]).filter(
    (value) => value !== undefined,
  );
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(redact(message, secrets));
  process.exitCode = 1;
}

async function main() {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      months: { type: "string", default: "2" },
      headed: { type: "boolean", default: false },
    },
  });
  const args = v.parse(
    v.object({
      source: v.picklist(["fixture", "moneyforward"], "--source must be fixture or moneyforward"),
      "dry-run": v.boolean(),
      months: v.pipe(
        v.string(),
        v.transform(Number),
        v.integer("--months must be a whole number"),
        v.minValue(1),
        v.maxValue(120),
      ),
      headed: v.boolean(),
    }),
    values,
  );

  const source: Source =
    args.source === "fixture"
      ? fixtureSource
      : moneyforwardSource({ months: args.months, headed: args.headed });
  const result = await source.fetch();
  const parts = splitByMonth(result);

  if (args["dry-run"]) {
    console.log(JSON.stringify(summarize(result, parts.length), null, 2));
    return;
  }

  const ingest = ingestTarget();
  for (const [index, part] of parts.entries()) {
    const response = await fetch(ingest.url, {
      method: "POST",
      headers: ingest.headers,
      body: JSON.stringify(v.parse(scrapeResultSchema, part)),
      redirect: "manual",
    });
    if (!response.ok) {
      throw new Error(
        `POST ${ingest.url.href} failed with ${response.status}: ${await response.text()}`,
      );
    }
    console.log(
      JSON.stringify({
        event: "ingested",
        source: source.name,
        fetchedAt: result.fetchedAt,
        part: index + 1,
        of: parts.length,
        saved: await response.json(),
      }),
    );
  }
}

function ingestTarget() {
  const nonEmpty = v.pipe(v.string(), v.minLength(1));
  const env = v.parse(
    v.object({
      ASSET_DASHBOARD_URL: v.pipe(v.string(), v.url()),
      CF_ACCESS_CLIENT_ID: v.optional(nonEmpty),
      CF_ACCESS_CLIENT_SECRET: v.optional(nonEmpty),
    }),
    process.env,
  );

  const url = new URL("/api/ingest", env.ASSET_DASHBOARD_URL);
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  const headers = new Headers({ "Content-Type": "application/json" });
  if (env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET) {
    headers.set("CF-Access-Client-Id", env.CF_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", env.CF_ACCESS_CLIENT_SECRET);
  } else if (!isLocal) {
    throw new Error(
      "CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET are required for a remote ASSET_DASHBOARD_URL",
    );
  }
  if (isLocal) headers.set("X-Dev-Identity", "service");
  return { url, headers };
}
