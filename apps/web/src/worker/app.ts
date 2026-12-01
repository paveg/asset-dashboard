import { createDb } from "@money-daemon/db";
import { getLatestAssets } from "@money-daemon/db/queries/latest-assets";
import { getMonthlySummary } from "@money-daemon/db/queries/monthly-summary";
import { saveScrapeResult } from "@money-daemon/db/repositories/save-scrape-result";
import { scrapeResultSchema, yearMonthSchema } from "@money-daemon/db/types";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { JWTVerifyGetKey } from "jose";
import * as v from "valibot";
import { authenticate, parseAccessConfig, type AccessConfig, type Identity } from "./access.ts";

export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  INGEST_SERVICE_TOKEN_CLIENT_ID?: string;
  ACCESS_DEV_BYPASS?: string;
};

type AppEnv = {
  Bindings: Bindings;
  Variables: { config: AccessConfig; identity: Identity };
};

const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (c.var.identity.kind !== "user") return c.json({ error: "forbidden" }, 403);
  await next();
});

const requireIngestService = createMiddleware<AppEnv>(async (c, next) => {
  const { identity, config } = c.var;
  if (identity.kind !== "service" || identity.clientId !== config.ingestClientId) {
    return c.json({ error: "forbidden" }, 403);
  }
  await next();
});

export function createApp(keysFor: (issuer: string) => JWTVerifyGetKey) {
  return new Hono<AppEnv>()
    .use(async (c, next) => {
      const config = parseAccessConfig(c.env);
      const identity = await authenticate(c.req.raw, config, keysFor(config.issuer));
      if (!identity) return c.json({ error: "unauthorized" }, 401);
      c.set("config", config);
      c.set("identity", identity);
      await next();
    })
    .get("/api/summary", requireUser, async (c) => {
      const month = v.safeParse(yearMonthSchema, c.req.query("month"));
      if (!month.success) return c.json({ error: "month must be YYYY-MM" }, 400);
      return c.json(await getMonthlySummary(createDb(c.env.DB), month.output));
    })
    .get("/api/assets", requireUser, async (c) => c.json(await getLatestAssets(createDb(c.env.DB))))
    .post("/api/ingest", requireIngestService, async (c) => {
      const result = v.safeParse(scrapeResultSchema, await c.req.json().catch(() => null));
      if (!result.success) {
        return c.json({ error: "invalid scrape result", issues: v.flatten(result.issues) }, 400);
      }
      await saveScrapeResult(createDb(c.env.DB), result.output);
      return c.json({
        accounts: result.output.accounts.length,
        transactions: result.output.transactions.length,
        snapshots: result.output.snapshots.length,
        holdings: result.output.holdings.length,
        holdingSnapshots: result.output.holdingSnapshots.length,
        cardWithdrawals: result.output.cardWithdrawals.length,
      });
    })
    .all("/api/*", (c) => c.json({ error: "not found" }, 404))
    .get("*", requireUser, (c) => c.env.ASSETS.fetch(c.req.raw));
}
