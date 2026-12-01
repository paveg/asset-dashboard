import * as v from "valibot";
import { fixtureSource } from "./fixture-source.ts";

const nonEmpty = v.pipe(v.string(), v.minLength(1));
const env = v.parse(
  v.object({
    ASSET_DASHBOARD_URL: v.pipe(v.string(), v.url()),
    CF_ACCESS_CLIENT_ID: v.optional(nonEmpty),
    CF_ACCESS_CLIENT_SECRET: v.optional(nonEmpty),
  }),
  process.env,
);

const ingestUrl = new URL("/api/ingest", env.ASSET_DASHBOARD_URL);
const isLocal = ingestUrl.hostname === "localhost" || ingestUrl.hostname === "127.0.0.1";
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

const source = fixtureSource;
const result = await source.fetch();
const response = await fetch(ingestUrl, {
  method: "POST",
  headers,
  body: JSON.stringify(result),
  redirect: "manual",
});
if (!response.ok) {
  throw new Error(
    `POST ${ingestUrl.href} failed with ${response.status}: ${await response.text()}`,
  );
}

console.log(
  JSON.stringify({
    event: "ingested",
    source: source.name,
    fetchedAt: result.fetchedAt,
    saved: await response.json(),
  }),
);
