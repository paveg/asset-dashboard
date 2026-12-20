import { createDb } from "@asset-dashboard/db";
import {
  addDays,
  dayInMonth,
  endOfMonth,
  jstDateOf,
  monthsBetween,
} from "@asset-dashboard/db/domain/calendar";
import { getBalanceSheet } from "@asset-dashboard/db/queries/balance-sheet";
import { getCashForecast } from "@asset-dashboard/db/queries/cash-forecast";
import {
  listBanks,
  listCardSettlements,
  listManualFlows,
  listRecurringFlows,
} from "@asset-dashboard/db/queries/forecast-config";
import { getHoldings } from "@asset-dashboard/db/queries/holdings";
import { getCashFlowFreshness, getLatestAssets } from "@asset-dashboard/db/queries/latest-assets";
import { getCashflow, getMonthlySummary } from "@asset-dashboard/db/queries/monthly-summary";
import {
  getInvestmentHistory,
  getNetWorthHistory,
} from "@asset-dashboard/db/queries/monthly-history";
import { listTransactions } from "@asset-dashboard/db/queries/transactions";
import {
  createManualFlow,
  createRecurringFlow,
  deleteManualFlow,
  deleteRecurringFlow,
  setBalanceFloor,
  setCardSettlement,
  updateRecurringFlow,
  type ConfigResult,
} from "@asset-dashboard/db/repositories/forecast-config";
import { saveScrapeResult } from "@asset-dashboard/db/repositories/save-scrape-result";
import {
  balanceFloorInputSchema,
  cardSettlementInputSchema,
  isoDateSchema,
  manualFlowInputSchema,
  recurringFlowInputSchema,
  scrapeResultSchema,
  TRANSACTION_KINDS,
  yearMonthSchema,
} from "@asset-dashboard/db/types";
import { Hono, type Context } from "hono";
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

const MAX_FORECAST_DAYS = 366;

const forecastRangeSchema = v.object({
  from: v.optional(isoDateSchema),
  to: v.optional(isoDateSchema),
});

const MAX_CASHFLOW_MONTHS = 120;

const cashflowRangeSchema = v.pipe(
  v.object({ from: yearMonthSchema, to: yearMonthSchema }),
  v.check(
    ({ from, to }) => from <= to && monthsBetween(from, to) < MAX_CASHFLOW_MONTHS,
    `to must be on or after from and at most ${MAX_CASHFLOW_MONTHS} months from it`,
  ),
);

const nonEmpty = v.pipe(v.string(), v.minLength(1));

const MAX_TRANSACTION_DAYS = 366;

// A month, or a range of days from through to, never both.
const transactionPeriodSchema = v.pipe(
  v.union([
    v.object({ month: yearMonthSchema, from: v.undefined(), to: v.undefined() }),
    v.object({ month: v.undefined(), from: isoDateSchema, to: isoDateSchema }),
  ]),
  v.transform((period) =>
    period.month === undefined
      ? { from: period.from, to: period.to }
      : { from: dayInMonth(period.month, 1), to: endOfMonth(dayInMonth(period.month, 1)) },
  ),
  v.check(
    ({ from, to }) => from <= to && to <= addDays(from, MAX_TRANSACTION_DAYS),
    `to must be on or after from and within ${MAX_TRANSACTION_DAYS} days of it`,
  ),
);

const transactionFilterSchema = v.object({
  account: v.optional(nonEmpty),
  category: v.optional(nonEmpty),
  kind: v.optional(v.picklist(TRANSACTION_KINDS)),
  q: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100))),
  includeExcluded: v.pipe(
    v.optional(v.picklist(["true", "false"]), "false"),
    v.transform((value) => value === "true"),
  ),
});

const monthsSchema = v.pipe(
  v.optional(v.string(), "12"),
  v.digits(),
  v.transform(Number),
  v.minValue(1),
  v.maxValue(120),
);

// The asset history reaches back years, so its route returns every month
// unless asked for fewer.
const historyMonthsSchema = v.optional(
  v.pipe(v.string(), v.digits(), v.transform(Number), v.minValue(1), v.maxValue(1200)),
);

const idSchema = v.pipe(
  v.string(),
  v.digits(),
  v.transform(Number),
  v.safeInteger(),
  v.minValue(1),
);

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

async function parseBody<TSchema extends v.GenericSchema>(c: Context<AppEnv>, schema: TSchema) {
  return v.safeParse(schema, await c.req.json().catch(() => null));
}

function invalidBody(
  c: Context<AppEnv>,
  issues: [v.BaseIssue<unknown>, ...v.BaseIssue<unknown>[]],
) {
  return c.json({ error: "invalid body", issues: v.flatten(issues) }, 400);
}

function configResponse<T>(c: Context<AppEnv>, result: ConfigResult<T>, status: 200 | 201 = 200) {
  if (result.ok) return c.json(result.value, status);
  switch (result.error) {
    case "unknown_card":
      return c.json({ error: "no card account has this external id" }, 404);
    case "unknown_flow":
      return c.json({ error: "not found" }, 404);
    case "unknown_bank":
      return c.json({ error: "no bank account has this external id" }, 400);
  }
}

// `now` is the clock that decides today's date in JST.
export function createApp(
  keysFor: (issuer: string) => JWTVerifyGetKey,
  now: () => Date = () => new Date(),
) {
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
    .get("/api/cashflow", requireUser, async (c) => {
      const range = v.safeParse(cashflowRangeSchema, c.req.query());
      if (!range.success) {
        return c.json(
          {
            error: `from and to must be YYYY-MM, to on or after from, at most ${MAX_CASHFLOW_MONTHS} months`,
          },
          400,
        );
      }
      return c.json(await getCashflow(createDb(c.env.DB), range.output.from, range.output.to));
    })
    .get("/api/transactions", requireUser, async (c) => {
      const { month, from, to, ...query } = c.req.query();
      const period = v.safeParse(transactionPeriodSchema, { month, from, to });
      const filter = v.safeParse(transactionFilterSchema, query);
      if (!period.success || !filter.success) {
        return c.json(
          {
            error: `month must be YYYY-MM, or from and to YYYY-MM-DD within ${MAX_TRANSACTION_DAYS} days, not both; kind income, expense or transfer, q at most 100 characters, includeExcluded true or false`,
          },
          400,
        );
      }
      return c.json(
        await listTransactions(
          createDb(c.env.DB),
          { ...period.output, ...filter.output },
          jstDateOf(now()),
        ),
      );
    })
    .get("/api/assets/freshness", requireUser, async (c) =>
      c.json(await getCashFlowFreshness(createDb(c.env.DB))),
    )
    .get("/api/assets", requireUser, async (c) => c.json(await getLatestAssets(createDb(c.env.DB))))
    .get("/api/balance-sheet", requireUser, async (c) =>
      c.json(await getBalanceSheet(createDb(c.env.DB))),
    )
    .get("/api/cash-forecast", requireUser, async (c) => {
      const range = v.safeParse(forecastRangeSchema, c.req.query());
      if (!range.success) return c.json({ error: "from and to must be YYYY-MM-DD" }, 400);
      const today = jstDateOf(now());
      const from = range.output.from ?? today;
      // Through next month, so an open billing period withdrawn next month shows.
      const to = range.output.to ?? endOfMonth(addDays(endOfMonth(from), 1));
      if (to < from || addDays(from, MAX_FORECAST_DAYS) < to) {
        return c.json(
          { error: `to must be on or after from and within ${MAX_FORECAST_DAYS} days of it` },
          400,
        );
      }
      return c.json(await getCashForecast(createDb(c.env.DB), { from, to, today }));
    })
    .get("/api/banks", requireUser, async (c) => c.json(await listBanks(createDb(c.env.DB))))
    .get("/api/holdings", requireUser, async (c) => c.json(await getHoldings(createDb(c.env.DB))))
    .get("/api/investment-history", requireUser, async (c) => {
      const months = v.safeParse(monthsSchema, c.req.query("months"));
      if (!months.success) return c.json({ error: "months must be an integer from 1 to 120" }, 400);
      return c.json(await getInvestmentHistory(createDb(c.env.DB), months.output));
    })
    .get("/api/net-worth-history", requireUser, async (c) => {
      const months = v.safeParse(historyMonthsSchema, c.req.query("months"));
      if (!months.success) {
        return c.json({ error: "months must be an integer from 1 to 1200" }, 400);
      }
      return c.json(await getNetWorthHistory(createDb(c.env.DB), months.output));
    })
    .get("/api/card-settlements", requireUser, async (c) =>
      c.json(await listCardSettlements(createDb(c.env.DB), jstDateOf(now()))),
    )
    .put("/api/card-settlements/:cardExternalId", requireUser, async (c) => {
      const body = await parseBody(c, cardSettlementInputSchema);
      if (!body.success) return invalidBody(c, body.issues);
      const db = createDb(c.env.DB);
      return configResponse(
        c,
        await setCardSettlement(db, c.req.param("cardExternalId"), body.output),
      );
    })
    .get("/api/recurring-flows", requireUser, async (c) =>
      c.json(await listRecurringFlows(createDb(c.env.DB))),
    )
    .post("/api/recurring-flows", requireUser, async (c) => {
      const body = await parseBody(c, recurringFlowInputSchema);
      if (!body.success) return invalidBody(c, body.issues);
      return configResponse(c, await createRecurringFlow(createDb(c.env.DB), body.output), 201);
    })
    .put("/api/recurring-flows/:id", requireUser, async (c) => {
      const id = v.safeParse(idSchema, c.req.param("id"));
      if (!id.success) return c.json({ error: "not found" }, 404);
      const body = await parseBody(c, recurringFlowInputSchema);
      if (!body.success) return invalidBody(c, body.issues);
      return configResponse(
        c,
        await updateRecurringFlow(createDb(c.env.DB), id.output, body.output),
      );
    })
    .delete("/api/recurring-flows/:id", requireUser, async (c) => {
      const id = v.safeParse(idSchema, c.req.param("id"));
      if (!id.success) return c.json({ error: "not found" }, 404);
      const result = await deleteRecurringFlow(createDb(c.env.DB), id.output);
      return result.ok ? c.body(null, 204) : configResponse(c, result);
    })
    .get("/api/manual-flows", requireUser, async (c) =>
      c.json(await listManualFlows(createDb(c.env.DB))),
    )
    .post("/api/manual-flows", requireUser, async (c) => {
      const body = await parseBody(c, manualFlowInputSchema);
      if (!body.success) return invalidBody(c, body.issues);
      return configResponse(c, await createManualFlow(createDb(c.env.DB), body.output), 201);
    })
    .delete("/api/manual-flows/:id", requireUser, async (c) => {
      const id = v.safeParse(idSchema, c.req.param("id"));
      if (!id.success) return c.json({ error: "not found" }, 404);
      const result = await deleteManualFlow(createDb(c.env.DB), id.output);
      return result.ok ? c.body(null, 204) : configResponse(c, result);
    })
    .put("/api/balance-floors", requireUser, async (c) => {
      const body = await parseBody(c, balanceFloorInputSchema);
      if (!body.success) return invalidBody(c, body.issues);
      return configResponse(c, await setBalanceFloor(createDb(c.env.DB), body.output));
    })
    .post("/api/ingest", requireIngestService, async (c) => {
      const result = await parseBody(c, scrapeResultSchema);
      if (!result.success) {
        return c.json({ error: "invalid scrape result", issues: v.flatten(result.issues) }, 400);
      }
      const { deletionSkipped } = await saveScrapeResult(createDb(c.env.DB), result.output);
      for (const counts of deletionSkipped) {
        console.warn(JSON.stringify({ event: "deletion-skipped", ...counts }));
      }
      return c.json({
        accounts: result.output.accounts.length,
        transactions: result.output.transactions.length,
        snapshots: result.output.snapshots.length,
        holdings: result.output.holdings.length,
        holdingSnapshots: result.output.holdingSnapshots.length,
        cardWithdrawals: result.output.cardWithdrawals.length,
        assetHistory: result.output.assetHistory.length,
        liabilities: result.output.liabilities?.items.length ?? 0,
        deletionSkipped,
      });
    })
    .all("/api/*", (c) => c.json({ error: "not found" }, 404))
    .get("*", requireUser, (c) => c.env.ASSETS.fetch(c.req.raw));
}
