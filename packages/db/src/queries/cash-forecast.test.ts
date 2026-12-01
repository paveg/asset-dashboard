import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import * as v from "valibot";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import {
  createManualFlow,
  createRecurringFlow,
  setBalanceFloor,
  setCardSettlement,
} from "../repositories/forecast-config.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import {
  balanceFloorInputSchema,
  isoDateSchema,
  manualFlowInputSchema,
  recurringFlowInputSchema,
} from "../types.ts";
import { getCashForecast } from "./cash-forecast.ts";

const db = createDb(env.DB);
const december = {
  from: v.parse(isoDateSchema, "2026-12-01"),
  to: v.parse(isoDateSchema, "2026-12-31"),
};

async function seed() {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-10-31", category: "預金・現金", amount: 999_999 },
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_000 },
        { accountExternalId: "bank", date: "2026-11-30", category: "外貨預金", amount: 600 },
        {
          accountExternalId: "securities",
          date: "2026-11-30",
          category: "投資信託",
          amount: 800_000,
        },
      ],
      cardWithdrawals: [
        { statementMonth: "2026-10", date: "2026-11-10", amount: 1_000 },
        { statementMonth: "2026-11", date: "2026-12-10", amount: 440_400, confirmed: false },
      ],
    }),
  );
  await createRecurringFlow(
    db,
    v.parse(recurringFlowInputSchema, {
      accountExternalId: "bank",
      dayOfMonth: 25,
      amount: 320_000,
      description: "給与",
    }),
  );
  await createManualFlow(
    db,
    v.parse(manualFlowInputSchema, {
      accountExternalId: "savings",
      date: "2026-12-18",
      amount: -42_000,
      description: "帰省",
    }),
  );
}

it("projects each bank from its latest snapshot with no settlement yet", async () => {
  await seed();

  const forecast = await getCashForecast(db, december);

  expect(
    forecast.banks.map(({ account, balanceDate, startBalance, floor }) => ({
      bank: account.externalId,
      balanceDate,
      startBalance,
      floor,
    })),
  ).toEqual([
    { bank: "bank", balanceDate: "2026-11-30", startBalance: 488_600, floor: 0 },
    { bank: "savings", balanceDate: null, startBalance: 0, floor: 0 },
  ]);
  expect(forecast.unmappedCards).toEqual([
    {
      card: { externalId: "card", name: "Card", institution: "Test Card" },
      withdrawals: [
        { statementMonth: "2026-11", date: "2026-12-10", amount: 440_400, confirmed: false },
      ],
    },
  ]);
  expect(forecast.total).toMatchObject({
    startBalance: 488_600,
    minBalance: 6_200,
    minDate: "2026-12-18",
    endBalance: 326_200,
  });
});

it("charges a card to its settlement bank and suggests a transfer to keep each floor", async () => {
  await seed();
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "savings",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 631_400,
        },
      ],
      cardWithdrawals: [
        { statementMonth: "2026-11", date: "2026-12-10", amount: 440_400, confirmed: false },
      ],
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "bank" });
  for (const floor of [
    { scope: "total", floor: 300_000 },
    { scope: "account", accountExternalId: "bank", floor: 100_000 },
    { scope: "account", accountExternalId: "savings", floor: 100_000 },
  ]) {
    await setBalanceFloor(db, v.parse(balanceFloorInputSchema, floor));
  }

  const forecast = await getCashForecast(db, december);

  expect(forecast.unmappedCards).toEqual([]);
  expect(forecast.banks[0]).toMatchObject({
    startBalance: 488_600,
    minBalance: 48_200,
    minDate: "2026-12-10",
    floor: 100_000,
    floorBreachDate: "2026-12-10",
    endBalance: 368_200,
  });
  expect(
    forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount })),
  ).toEqual([
    { kind: "card_withdrawal", date: "2026-12-10", amount: -440_400 },
    { kind: "recurring", date: "2026-12-25", amount: 320_000 },
  ]);
  expect(forecast.total).toMatchObject({
    startBalance: 1_120_000,
    floor: 300_000,
    floorBreachDate: null,
  });
  expect(forecast.suggestions).toEqual([
    {
      destination: { externalId: "bank", name: "Main", institution: "Test Bank" },
      deadline: "2026-12-09",
      shortfall: 51_800,
      transfers: [
        {
          source: { externalId: "savings", name: "Savings", institution: "Other Bank" },
          amount: 51_800,
        },
      ],
      uncovered: 0,
    },
  ]);
});

it("applies the flows between the snapshot and the range start to the starting balance", async () => {
  await seed();
  await setCardSettlement(db, "card", { bankExternalId: "bank" });
  await createManualFlow(
    db,
    v.parse(manualFlowInputSchema, {
      accountExternalId: "bank",
      date: "2026-12-12",
      amount: -10_000,
      description: "家電",
    }),
  );

  const forecast = await getCashForecast(db, {
    from: v.parse(isoDateSchema, "2026-12-15"),
    to: v.parse(isoDateSchema, "2026-12-31"),
  });

  expect(forecast.banks[0]).toMatchObject({
    balanceDate: "2026-11-30",
    effectiveFrom: "2026-12-15",
    startBalance: 38_200,
    endBalance: 358_200,
  });
});

it("starts January where December ends", async () => {
  await seed();
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "savings",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 631_400,
        },
      ],
      cardWithdrawals: [{ statementMonth: "2026-11", date: "2026-12-10", amount: 440_400 }],
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "bank" });

  const decemberForecast = await getCashForecast(db, december);
  const januaryForecast = await getCashForecast(db, {
    from: v.parse(isoDateSchema, "2027-01-01"),
    to: v.parse(isoDateSchema, "2027-01-31"),
  });

  expect(januaryForecast.banks.map((bank) => bank.startBalance)).toEqual([368_200, 589_400]);
  expect(januaryForecast.banks.map((bank) => bank.startBalance)).toEqual(
    decemberForecast.banks.map((bank) => bank.endBalance),
  );
  expect(januaryForecast.total.startBalance).toBe(decemberForecast.total.endBalance);
});

it("keeps one floor per scope, the latest one set", async () => {
  await seed();
  for (const floor of [
    { scope: "total", floor: 100_000 },
    { scope: "total", floor: 200_000 },
    { scope: "account", accountExternalId: "bank", floor: 50_000 },
    { scope: "account", accountExternalId: "bank", floor: 70_000 },
  ]) {
    await setBalanceFloor(db, v.parse(balanceFloorInputSchema, floor));
  }

  const forecast = await getCashForecast(db, december);

  expect(forecast.total.floor).toBe(200_000);
  expect(forecast.banks.map((bank) => bank.floor)).toEqual([70_000, 0]);
});
