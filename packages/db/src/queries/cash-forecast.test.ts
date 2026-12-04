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
import { addDays, addMonths, dayInMonth, monthOf, nextWeekday } from "../domain/calendar.ts";
import {
  balanceFloorInputSchema,
  isoDateSchema,
  manualFlowInputSchema,
  recurringFlowInputSchema,
  yearMonthSchema,
} from "../types.ts";
import { getCashForecast } from "./cash-forecast.ts";

const db = createDb(env.DB);
const today = v.parse(isoDateSchema, "2026-12-01");
const december = { from: today, to: v.parse(isoDateSchema, "2026-12-31"), today };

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
        {
          statementMonth: "2026-11",
          date: "2026-12-10",
          amount: 440_400,
          basis: { kind: "unconfirmed" },
        },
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
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });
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

function cardPayment(externalId: string, accountExternalId: string, date: string) {
  return {
    externalId,
    accountExternalId,
    date,
    amount: -30_000,
    categoryMajor: "振替",
    isTransfer: true,
    counterpartAccountExternalId: "card",
  };
}

it("charges a card without a setting to the bank that last paid it, until one is set", async () => {
  await seed();
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        cardPayment("october-payment", "bank", "2026-10-27"),
        cardPayment("november-payment", "savings", "2026-11-10"),
        // A later inflow from the card is not a payment.
        { ...cardPayment("refund", "bank", "2026-11-20"), amount: 30_000 },
      ],
      cardWithdrawals: [{ statementMonth: "2026-11", date: "2026-12-10", amount: 440_400 }],
    }),
  );
  const chargedBanks = async () =>
    (await getCashForecast(db, december)).banks.flatMap((bank) =>
      bank.events
        .filter((event) => event.kind === "card_withdrawal")
        .map(() => bank.account.externalId),
    );

  const derived = await getCashForecast(db, december);
  const derivedBanks = await chargedBanks();
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });

  expect(derived.unmappedCards).toEqual([]);
  expect(derivedBanks).toEqual(["savings"]);
  expect(await chargedBanks()).toEqual(["bank"]);
});

it("applies the flows between the snapshot and the range start to the starting balance", async () => {
  await seed();
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });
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
    today,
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
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });

  const decemberForecast = await getCashForecast(db, december);
  const januaryForecast = await getCashForecast(db, {
    from: v.parse(isoDateSchema, "2027-01-01"),
    to: v.parse(isoDateSchema, "2027-01-31"),
    today,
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

function spend(externalId: string, date: string, amount: number) {
  return { externalId, accountExternalId: "card", date, amount, categoryMajor: "食費" };
}

async function seedCardSpending(
  cardWithdrawals: Parameters<typeof scrapeResult>[0]["cardWithdrawals"] = [],
) {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_600 },
      ],
      transactions: [
        spend("oct", "2026-10-31", -9_999),
        spend("nov-a", "2026-11-03", -30_000),
        spend("nov-b", "2026-11-30", -12_000),
        // The bank's payment of October's bill, an inbound transfer.
        { ...spend("nov-repayment", "2026-11-10", 50_000), isTransfer: true },
        { ...spend("nov-bank", "2026-11-12", -7_000), accountExternalId: "bank" },
        spend("dec", "2026-12-01", -1_000),
      ],
      cardWithdrawals,
    }),
  );
}

const monthEndClosing = { closingDay: 31, withdrawalDay: 27, withdrawalMonthOffset: 1 } as const;

it("estimates a card's withdrawal from its spending and charges it to the settlement bank", async () => {
  await seedCardSpending();
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: monthEndClosing });

  const forecast = await getCashForecast(db, december);

  expect(forecast.unmappedCards).toEqual([]);
  // 2026-12-27 is a Sunday.
  expect(forecast.banks[0]?.events).toEqual([
    {
      kind: "card_withdrawal",
      card: { externalId: "card", name: "Card", institution: "Test Card" },
      statementMonth: "2026-11",
      date: "2026-12-28",
      accountExternalId: "bank",
      amount: -42_000,
      description: "Card",
      basis: { kind: "estimated", periodStart: "2026-11-01", periodEnd: "2026-11-30", open: false },
      balanceAfter: 446_600,
    },
  ]);
});

it("estimates a card's 積立 the card bills, nets a refund, and leaves out the bank's repayment", async () => {
  // MoneyForward lists the fund 積立 charged to the card as a transfer with
  // no other side, and the bank's payment of the card as an inbound one.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_600 },
      ],
      transactions: [
        spend("nov-shop", "2026-11-03", -30_000),
        {
          ...spend("nov-fund", "2026-11-04", -33_000),
          categoryMajor: "振替",
          description: "投信積立サービス(翌月買付分)",
          isTransfer: true,
        },
        spend("nov-refund", "2026-11-08", 2_000),
        {
          ...spend("nov-repayment", "2026-11-27", 61_000),
          categoryMajor: "振替",
          isTransfer: true,
        },
      ],
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: monthEndClosing });

  const forecast = await getCashForecast(db, december);

  // 2026-12-27 is a Sunday.
  expect(forecast.banks[0]?.events.map(({ date, amount }) => ({ date, amount }))).toEqual([
    { date: "2026-12-28", amount: -61_000 },
  ]);
});

it("folds an estimate between the snapshot and the range start into the starting balance", async () => {
  await seedCardSpending();
  await setCardSettlement(db, "card", {
    bankExternalId: "bank",
    billing: { ...monthEndClosing, withdrawalDay: 10 },
  });

  const forecast = await getCashForecast(db, {
    from: v.parse(isoDateSchema, "2026-12-15"),
    to: december.to,
    today,
  });

  expect(forecast.banks[0]).toMatchObject({ startBalance: 446_600, events: [] });
});

it("uses the scraped statement in place of the estimate for the same month", async () => {
  await seedCardSpending([
    { statementMonth: "2026-11", date: "2026-12-28", amount: 45_000, confirmed: false },
  ]);
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: monthEndClosing });

  const forecast = await getCashForecast(db, december);

  expect(
    forecast.banks[0]?.events.map(({ date, amount, kind }) => ({ date, amount, kind })),
  ).toEqual([{ date: "2026-12-28", amount: -45_000, kind: "card_withdrawal" }]);
  expect(forecast.banks[0]?.events[0]).toMatchObject({ basis: { kind: "unconfirmed" } });
});

// Spending on the card from April through November that varies day by day,
// and the bank's payment of each month's spending on the 27th of the next,
// from June on: a card billed 末日締め翌月27日 with no setting.
async function seedBilledCard() {
  const spending = Array.from({ length: 244 }, (_, index) => {
    const date = addDays(v.parse(isoDateSchema, "2026-04-01"), index);
    const amount =
      index % 3 === 1 ? 0 : -(500 + ((index * 7_919) % 9_000) * (index % 11 === 0 ? 5 : 1));
    return { externalId: `spend-${date}`, date, amount };
  }).filter((row) => row.amount !== 0);
  const payments = ["06", "07", "08", "09", "10", "11"].map((month) => {
    const billed = spending.filter(
      (row) => monthOf(row.date) === addMonths(v.parse(yearMonthSchema, `2026-${month}`), -1),
    );
    const date = nextWeekday(dayInMonth(v.parse(yearMonthSchema, `2026-${month}`), 27));
    return {
      ...cardPayment(`payment-${month}`, "bank", date),
      amount: billed.reduce((sum, row) => sum + row.amount, 0),
    };
  });
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_600 },
      ],
      transactions: [
        ...spending.map((row) => spend(row.externalId, row.date, row.amount)),
        ...payments,
      ],
    }),
  );
  return spending
    .filter((row) => monthOf(row.date) === "2026-11")
    .reduce((sum, row) => sum + row.amount, 0);
}

it("estimates a card with no setting by the billing rule its payments follow", async () => {
  const november = await seedBilledCard();

  const forecast = await getCashForecast(db, december);

  expect(forecast.excludedCards).toEqual([]);
  // 2026-12-27 is a Sunday.
  expect(forecast.banks[0]?.events).toMatchObject([
    {
      kind: "card_withdrawal",
      date: "2026-12-28",
      accountExternalId: "bank",
      amount: november,
      basis: { kind: "estimated", periodStart: "2026-11-01", periodEnd: "2026-11-30" },
    },
  ]);
});

it("keeps a configured billing rule over the one the payments follow", async () => {
  await seedBilledCard();
  await setCardSettlement(db, "card", {
    bankExternalId: "bank",
    billing: { ...monthEndClosing, withdrawalDay: 10 },
  });

  const forecast = await getCashForecast(db, december);

  expect(forecast.banks[0]?.events.map(({ date }) => date)).toEqual(["2026-12-10"]);
});

// A card used on days 1-3 and 11-28 of each month only, from `since`
// through `until`, plus `extra`, so every closing day from the 3rd through
// the 10th bills the same. The issuer closes it on `closingDay` and
// withdraws on the 27th of the next month, and books each of `bookedLate`
// the day after its date.
function quietCard({
  closingDay,
  since,
  until,
  extra = [],
  bookedLate = [],
}: {
  closingDay: number;
  since: string;
  until: string;
  extra?: ReturnType<typeof spend>[];
  bookedLate?: ReturnType<typeof spend>[];
}) {
  const rows = [...extra];
  for (let date = v.parse(isoDateSchema, since), index = 0; date <= until; index++) {
    const dayOfMonth = Number(date.slice(8));
    if (dayOfMonth <= 3 || (11 <= dayOfMonth && dayOfMonth <= 28)) {
      rows.push(spend(`spend-${date}`, date, -(1_000 + ((index * 7_919) % 9_000))));
    }
    date = addDays(date, 1);
  }
  // The true bill withdrawn in `month`, of the spending known so far.
  const bill = (month: string) => {
    const closing = (offset: number) =>
      dayInMonth(addMonths(v.parse(yearMonthSchema, month), offset), closingDay);
    const [start, end] = [addDays(closing(-2), 1), closing(-1)];
    return -rows
      .filter((row) => {
        const booked = bookedLate.includes(row)
          ? addDays(v.parse(isoDateSchema, row.date), 1)
          : row.date;
        return start <= booked && booked <= end;
      })
      .reduce((sum, row) => sum + row.amount, 0);
  };
  const payments = (months: string[]) =>
    months.map((month) => ({
      ...cardPayment(
        `payment-${month}`,
        "bank",
        nextWeekday(dayInMonth(v.parse(yearMonthSchema, month), 27)),
      ),
      amount: -bill(month),
    }));
  return { rows, bill, payments };
}

// The card withdrawals of `forecast` through `date`, as a positive amount.
function withdrawnBy(forecast: Awaited<ReturnType<typeof getCashForecast>>, date: string) {
  return -forecast.banks
    .flatMap((bank) => bank.events)
    .filter((event) => event.kind === "card_withdrawal" && event.date <= date)
    .reduce((sum, event) => sum + event.amount, 0);
}

it("counts a purchase after the true closing day in the bill after a scraped one, though a later closing day fits", async () => {
  const asOf = v.parse(isoDateSchema, "2026-10-12");
  const card = quietCard({
    closingDay: 5,
    since: "2026-02-06",
    until: asOf,
    extra: [spend("large", "2026-10-07", -100_000)],
  });
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "bank",
          date: "2026-10-11",
          category: "預金・現金",
          amount: 1_000_000,
        },
      ],
      transactions: [
        ...card.rows,
        ...card.payments(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]),
      ],
      // MoneyForward lists the bill closed on 10/5, withdrawn 11/27.
      cardWithdrawals: [
        { statementMonth: "2026-10", date: "2026-11-27", amount: card.bill("2026-11") },
      ],
    }),
  );

  const forecast = await getCashForecast(db, {
    from: asOf,
    to: v.parse(isoDateSchema, "2026-12-31"),
    today: asOf,
  });

  expect(withdrawnBy(forecast, "2026-12-31")).toBeGreaterThanOrEqual(
    card.bill("2026-10") + card.bill("2026-11") + card.bill("2026-12"),
  );
});

it("withdraws a purchase on the true closing day with its own bill, though a purchase booked late made an earlier day fit closer", async () => {
  const asOf = v.parse(isoDateSchema, "2026-11-12");
  const late = spend("late", "2026-07-10", -50_000);
  const card = quietCard({
    closingDay: 10,
    since: "2026-03-11",
    until: asOf,
    extra: [late, spend("large", "2026-11-10", -100_000)],
    bookedLate: [late],
  });
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "bank",
          date: "2026-11-11",
          category: "預金・現金",
          amount: 1_000_000,
        },
      ],
      transactions: [
        ...card.rows,
        ...card.payments(["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
      ],
    }),
  );

  const forecast = await getCashForecast(db, {
    from: asOf,
    to: v.parse(isoDateSchema, "2026-12-31"),
    today: asOf,
  });

  expect(withdrawnBy(forecast, "2026-11-30")).toBeGreaterThanOrEqual(card.bill("2026-11"));
  expect(withdrawnBy(forecast, "2026-12-31")).toBeGreaterThanOrEqual(
    card.bill("2026-11") + card.bill("2026-12"),
  );
});

it("lists a card used lately whose billing it cannot infer as left out", async () => {
  await seedCardSpending();

  const forecast = await getCashForecast(db, december);

  expect(forecast.excludedCards).toEqual([
    {
      card: { externalId: "card", name: "Card", institution: "Test Card" },
      reason: "no-settlement-bank",
    },
  ]);
});

function repayment(externalId: string, date: string) {
  return {
    externalId,
    date,
    amount: -38_500,
    categoryMajor: "自動車",
    categoryMinor: "自動車ローン",
    description: "ローン",
  };
}

it("charges a loan's monthly repayment to its bank until this month's is paid", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_600 },
      ],
      transactions: [repayment("october", "2026-10-23"), repayment("november", "2026-11-24")],
    }),
  );

  const unpaid = await getCashForecast(db, december);
  await saveScrapeResult(db, scrapeResult({ transactions: [repayment("december", "2026-12-23")] }));
  const paid = await getCashForecast(db, {
    ...december,
    today: v.parse(isoDateSchema, "2026-12-24"),
  });

  expect(unpaid.banks[0]?.events).toEqual([
    {
      kind: "loan_repayment",
      accountExternalId: "bank",
      categoryMinor: "自動車ローン",
      lastPaymentDate: "2026-11-24",
      history: {
        months: 2,
        first: "2026-10-23",
        last: "2026-11-24",
        least: 38_500,
        most: 38_500,
        payments: ["october", "november"],
      },
      date: "2026-12-23",
      amount: -38_500,
      description: "ローン",
      balanceAfter: 450_100,
    },
  ]);
  // The other bank never paid the loan.
  expect(unpaid.banks[1]?.events).toEqual([]);
  expect(paid.banks[0]?.events).toEqual([]);
});

it("still charges a past-due repayment missing from today's snapshot", async () => {
  // Today's scrape came before December's repayment posted.
  const christmasEve = v.parse(isoDateSchema, "2026-12-24");
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-12-24", category: "預金・現金", amount: 488_600 },
      ],
      transactions: [repayment("october", "2026-10-23"), repayment("november", "2026-11-24")],
    }),
  );

  const forecast = await getCashForecast(db, {
    from: christmasEve,
    to: december.to,
    today: christmasEve,
  });

  expect(
    forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount })),
  ).toEqual([{ kind: "loan_repayment", date: "2026-12-25", amount: -38_500 }]);
});

function housingRepayment(externalId: string, date: string, amount = -50_000) {
  return {
    externalId,
    date,
    amount,
    categoryMajor: "住宅",
    categoryMinor: "住宅ローン",
    description: "住宅ローン",
  };
}

function loanEventsOf(forecast: Awaited<ReturnType<typeof getCashForecast>>) {
  return forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount }));
}

it("charges a month-end repayment once a month when a weekend moved one into the next", async () => {
  // Due on the last day. 2026-10-31 is a Saturday, so October's posted 11/02.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-02", category: "預金・現金", amount: 500_000 },
      ],
      transactions: [
        housingRepayment("august", "2026-08-31"),
        housingRepayment("september", "2026-09-30"),
        housingRepayment("october", "2026-11-02"),
      ],
    }),
  );
  const novemberThird = v.parse(isoDateSchema, "2026-11-03");
  const inNovember = await getCashForecast(db, {
    from: novemberThird,
    to: december.to,
    today: novemberThird,
  });

  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-12-03", category: "預金・現金", amount: 450_000 },
      ],
      transactions: [housingRepayment("november", "2026-11-30")],
    }),
  );
  const decemberThird = v.parse(isoDateSchema, "2026-12-03");
  const inDecember = await getCashForecast(db, {
    from: decemberThird,
    to: v.parse(isoDateSchema, "2027-01-31"),
    today: decemberThird,
  });

  expect(loanEventsOf(inNovember)).toEqual([
    { kind: "loan_repayment", date: "2026-11-30", amount: -50_000 },
    { kind: "loan_repayment", date: "2026-12-31", amount: -50_000 },
  ]);
  // 2027-01-31 is a Sunday, so January's repayment falls after the window.
  expect(loanEventsOf(inDecember)).toEqual([
    { kind: "loan_repayment", date: "2026-12-31", amount: -50_000 },
  ]);
});

it("keeps charging last month's unposted repayment after the month turns", async () => {
  // Due on the 30th. The 11/30 scrape came before November's repayment posted.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 500_000 },
      ],
      transactions: [
        housingRepayment("september", "2026-09-30"),
        housingRepayment("october", "2026-10-30"),
      ],
    }),
  );
  const novemberThirtieth = v.parse(isoDateSchema, "2026-11-30");

  const onNovemberThirtieth = await getCashForecast(db, {
    from: novemberThirtieth,
    to: december.to,
    today: novemberThirtieth,
  });
  const onDecemberFirst = await getCashForecast(db, december);

  expect(onNovemberThirtieth.banks[0]?.endBalance).toBe(400_000);
  expect(loanEventsOf(onDecemberFirst)).toEqual([
    { kind: "loan_repayment", date: "2026-12-01", amount: -50_000 },
    { kind: "loan_repayment", date: "2026-12-30", amount: -50_000 },
  ]);
  expect(onDecemberFirst.banks[0]?.endBalance).toBe(400_000);
});

it("charges each of two loans that share a bank, description and category", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 500_000 },
      ],
      transactions: [
        housingRepayment("large-october", "2026-10-27", -80_000),
        housingRepayment("small-october", "2026-10-27", -30_000),
        housingRepayment("large-november", "2026-11-27", -80_000),
        housingRepayment("small-november", "2026-11-27", -30_000),
      ],
    }),
  );

  const forecast = await getCashForecast(db, december);

  // 2026-12-27 is a Sunday.
  expect(loanEventsOf(forecast)).toEqual([
    { kind: "loan_repayment", date: "2026-12-28", amount: -80_000 },
    { kind: "loan_repayment", date: "2026-12-28", amount: -30_000 },
  ]);
  expect(forecast.banks[0]?.endBalance).toBe(390_000);
});

function salary(externalId: string, date: string) {
  return {
    externalId,
    date,
    amount: 300_000,
    categoryMajor: "収入",
    categoryMinor: "給与",
    description: "給与 テスト商事",
  };
}

it("adds the expected salary before a withdrawal that would breach the floor", async () => {
  const cardWithdrawals = [{ statementMonth: "2026-11", date: "2026-12-28", amount: 200_000 }];
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 150_000 },
        {
          accountExternalId: "savings",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 500_000,
        },
      ],
      cardWithdrawals,
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });
  await setBalanceFloor(
    db,
    v.parse(balanceFloorInputSchema, {
      scope: "account",
      accountExternalId: "bank",
      floor: 100_000,
    }),
  );
  const withoutSalary = await getCashForecast(db, december);

  // 2026-10-25 is a Sunday, so October's salary came on Friday the 23rd.
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        salary("september", "2026-09-25"),
        salary("october", "2026-10-23"),
        salary("november", "2026-11-25"),
      ],
      cardWithdrawals,
    }),
  );
  const withSalary = await getCashForecast(db, december);

  expect(withoutSalary.suggestions.map(({ shortfall }) => shortfall)).toEqual([150_000]);
  expect(withSalary.banks[0]?.events).toEqual([
    {
      kind: "income",
      accountExternalId: "bank",
      categoryMinor: "給与",
      history: {
        months: 3,
        first: "2026-09-25",
        last: "2026-11-25",
        least: 300_000,
        most: 300_000,
        payments: ["september", "october", "november"],
      },
      date: "2026-12-25",
      amount: 300_000,
      description: "給与 テスト商事",
      balanceAfter: 450_000,
    },
    expect.objectContaining({ kind: "card_withdrawal", date: "2026-12-28", balanceAfter: 250_000 }),
  ]);
  expect(withSalary.banks[0]).toMatchObject({ minBalance: 150_000, floorBreachDate: null });
  // The salary reaches only the bank it came to.
  expect(withSalary.banks[1]?.events).toEqual([]);
  expect(withSalary.suggestions).toEqual([]);
});

it("stops expecting this month's salary once it posts or its payday passes", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-12-27", category: "預金・現金", amount: 150_000 },
      ],
      transactions: [
        salary("september", "2026-09-25"),
        salary("october", "2026-10-23"),
        salary("november", "2026-11-25"),
      ],
    }),
  );
  const lateDecember = v.parse(isoDateSchema, "2026-12-28");
  const range = {
    from: lateDecember,
    to: v.parse(isoDateSchema, "2027-01-31"),
    today: lateDecember,
  };

  const missed = await getCashForecast(db, range);
  await saveScrapeResult(db, scrapeResult({ transactions: [salary("december", "2026-12-25")] }));
  const paid = await getCashForecast(db, range);

  for (const forecast of [missed, paid]) {
    expect(
      forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount })),
    ).toEqual([{ kind: "income", date: "2027-01-25", amount: 300_000 }]);
  }
});

it("expects a salary that pays less every November at its usual amount after November", async () => {
  // Paid on the 15th, or the Friday before a weekend, at 130,000 each
  // November.
  const paydays = [
    "2025-11-14",
    "2025-12-15",
    "2026-01-15",
    "2026-02-13",
    "2026-03-13",
    "2026-04-15",
    "2026-05-15",
    "2026-06-15",
    "2026-07-15",
    "2026-08-14",
    "2026-09-15",
    "2026-10-15",
    "2026-11-13",
  ];
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-12-04", category: "預金・現金", amount: 100_000 },
      ],
      transactions: paydays.map((date) => ({
        ...salary(date, date),
        amount: date.slice(5, 7) === "11" ? 130_000 : 300_000,
      })),
    }),
  );
  const earlyDecember = v.parse(isoDateSchema, "2026-12-05");

  const forecast = await getCashForecast(db, {
    from: earlyDecember,
    to: v.parse(isoDateSchema, "2027-01-31"),
    today: earlyDecember,
  });

  expect(
    forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount })),
  ).toEqual([
    { kind: "income", date: "2026-12-15", amount: 300_000 },
    { kind: "income", date: "2027-01-15", amount: 300_000 },
  ]);
});

function waterBill(externalId: string, date: string, amount: number) {
  return {
    externalId,
    date,
    amount,
    categoryMajor: "水道・光熱費",
    categoryMinor: "水道代",
    description: "水道料金",
  };
}

function savingsTransfer(externalId: string, date: string) {
  return {
    externalId,
    date,
    amount: -50_000,
    categoryMajor: "振替",
    description: "定額自動振替",
    isTransfer: true,
    counterpartAccountExternalId: "savings",
  };
}

it("charges a monthly bill and moves a standing transfer between banks", async () => {
  // 2026-11-15 is a Sunday, so November's bill posted on the 16th. Each month
  // the bank also pays the card by transfer, which the card's statement
  // already charges, and moves 50,000 to savings, whose own transactions
  // expect it there.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 488_000 },
        {
          accountExternalId: "savings",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 10_000,
        },
      ],
      transactions: [
        waterBill("bill-09", "2026-09-15", -2_233),
        waterBill("bill-10", "2026-10-15", -3_300),
        waterBill("bill-11", "2026-11-16", -2_810),
        ...["09-25", "10-26", "11-25"].flatMap((day) => [
          cardPayment(`card-${day}`, "bank", `2026-${day}`),
          savingsTransfer(`out-${day}`, `2026-${day}`),
          {
            ...savingsTransfer(`in-${day}`, `2026-${day}`),
            accountExternalId: "savings",
            amount: 50_000,
            counterpartAccountExternalId: "bank",
          },
        ]),
      ],
      cardWithdrawals: [{ statementMonth: "2026-11", date: "2026-12-10", amount: 30_000 }],
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "bank", billing: null });

  const forecast = await getCashForecast(db, december);
  const eventsOf = (index: number) =>
    forecast.banks[index]?.events.map(({ kind, date, amount, balanceAfter }) => ({
      kind,
      date,
      amount,
      balanceAfter,
    }));

  expect(forecast.banks.map(({ account }) => account.externalId)).toEqual(["bank", "savings"]);
  expect(eventsOf(0)).toEqual([
    { kind: "card_withdrawal", date: "2026-12-10", amount: -30_000, balanceAfter: 458_000 },
    { kind: "periodic", date: "2026-12-15", amount: -3_300, balanceAfter: 454_700 },
    { kind: "periodic", date: "2026-12-25", amount: -50_000, balanceAfter: 404_700 },
  ]);
  expect(eventsOf(1)).toEqual([
    { kind: "periodic", date: "2026-12-25", amount: 50_000, balanceAfter: 60_000 },
  ]);
  // The total leaves the transfer out, since it moves no money in or out.
  expect(forecast.total).toMatchObject({ startBalance: 498_000, endBalance: 464_700 });
  expect(forecast.total.events.map(({ amount }) => amount)).toEqual([-30_000, -3_300]);
  expect(forecast.banks[1]?.events[0]).toMatchObject({
    accountExternalId: "savings",
    transferAccountExternalId: "bank",
  });
  expect(forecast.banks[0]?.events[1]).toMatchObject({
    categoryMinor: "水道代",
    history: { months: 3, first: "2026-09-15", last: "2026-11-16", least: 2_233, most: 3_300 },
    transferAccountExternalId: null,
  });
});

const range = (from: string, to: string) => ({
  from: v.parse(isoDateSchema, from),
  to: v.parse(isoDateSchema, to),
  today: v.parse(isoDateSchema, from),
});

function deposit(accountExternalId: string, date: string, amount: number) {
  return { accountExternalId, date, category: "預金・現金", amount };
}

// A transfer from `from`, or to it when amount is positive, whose other side
// is `to`, or 未設定 when null.
function transfer(
  externalId: string,
  date: string,
  amount: number,
  to: string | null,
  from = "bank",
) {
  return {
    externalId,
    accountExternalId: from,
    date,
    amount,
    categoryMajor: "振替",
    description: "定額自動振替",
    isTransfer: true,
    counterpartAccountExternalId: to,
  };
}

// A standing 50,000 transfer from bank to savings on `date`, listed by both.
function bothSides(date: string) {
  return [
    transfer(`out-${date}`, date, -50_000, "savings"),
    transfer(`in-${date}`, date, 50_000, "bank", "savings"),
  ];
}

function bankEvents(forecast: Awaited<ReturnType<typeof getCashForecast>>, externalId: string) {
  return forecast.banks
    .find(({ account }) => account.externalId === externalId)
    ?.events.map(({ kind, date, amount }) => ({ kind, date, amount }));
}

it("moves a standing transfer neither way once both banks list it", async () => {
  // On the 3rd of each month; 10/3 is a Saturday.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        deposit("bank", "2026-12-04", 350_000),
        deposit("savings", "2026-12-04", 210_000),
      ],
      transactions: ["2026-09-03", "2026-10-05", "2026-11-03", "2026-12-03"].flatMap(bothSides),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2026-12-31"));

  expect({ bank: bankEvents(forecast, "bank"), savings: bankEvents(forecast, "savings") }).toEqual({
    bank: [],
    savings: [],
  });
  expect(forecast.total).toMatchObject({ startBalance: 560_000, endBalance: 560_000 });
});

it("charges the bank a transfer leaves once the bank it reaches lists it, so it counts once", async () => {
  // On the 1st of each month; 11/1 is a Sunday. bank last synced on 11/30,
  // so its balance still holds December's 50,000, which savings' 12/4
  // balance holds too.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        deposit("bank", "2026-11-30", 500_000),
        deposit("savings", "2026-12-04", 100_000),
      ],
      transactions: [
        ...["2026-09-01", "2026-10-01", "2026-11-02"].flatMap(bothSides),
        transfer("in-2026-12-01", "2026-12-01", 50_000, "bank", "savings"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect({ bank: bankEvents(forecast, "bank"), savings: bankEvents(forecast, "savings") }).toEqual({
    bank: [{ kind: "periodic", date: "2027-01-01", amount: -50_000 }],
    savings: [{ kind: "periodic", date: "2027-01-01", amount: 50_000 }],
  });
  // 450,000 left at bank and 100,000 at savings.
  expect(forecast.total).toMatchObject({ startBalance: 550_000, endBalance: 550_000 });
});

it("credits the bank a transfer reaches once the bank it leaves lists it", async () => {
  // bank lists December's on 12/1 in its 12/4 balance; savings last synced
  // on 11/30, before it arrived.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 450_000), deposit("savings", "2026-11-30", 50_000)],
      transactions: [
        ...["2026-09-01", "2026-10-01", "2026-11-02"].flatMap(bothSides),
        transfer("out-2026-12-01", "2026-12-01", -50_000, "savings"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2026-12-31"));

  expect(forecast.total).toMatchObject({ startBalance: 550_000, endBalance: 550_000 });
  expect(bankEvents(forecast, "bank")).toEqual([]);
});

it("still moves a standing transfer after an unrelated inflow of its amount, so a floor breach shows", async () => {
  // On the 25th; 10/25 is a Sunday. A one-off refund of 50,000 reached
  // savings on 12/18.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-20", 60_000), deposit("savings", "2026-12-20", 10_000)],
      transactions: [
        ...["2026-09-25", "2026-10-26", "2026-11-25"].flatMap(bothSides),
        {
          externalId: "refund",
          accountExternalId: "savings",
          date: "2026-12-18",
          amount: 50_000,
          categoryMajor: "収入",
          categoryMinor: "臨時収入",
          description: "振込 カ)ホケン",
        },
      ],
    }),
  );
  await setBalanceFloor(
    db,
    v.parse(balanceFloorInputSchema, {
      scope: "account",
      accountExternalId: "bank",
      floor: 30_000,
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-20", "2026-12-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2026-12-25", amount: -50_000 },
  ]);
  expect(forecast.banks.find(({ account }) => account.externalId === "bank")).toMatchObject({
    floorBreachDate: "2026-12-25",
  });
});

function rent(date: string) {
  return {
    externalId: `rent-${date}`,
    accountExternalId: "bank",
    date,
    amount: -80_000,
    categoryMajor: "住宅",
    categoryMinor: "家賃・地代",
    description: "口座振替 家賃",
  };
}

function toSavings(externalId: string, date: string, description: string, income = false) {
  return {
    externalId,
    accountExternalId: "savings",
    date,
    amount: 80_000,
    categoryMajor: income ? "収入" : "未分類",
    categoryMinor: income ? "臨時収入" : "未分類",
    description,
  };
}

it("charges rent though a one-off inflow of its amount reached another bank", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-01", 500_000), deposit("savings", "2026-12-01", 10_000)],
      transactions: [
        rent("2026-09-28"),
        rent("2026-10-27"),
        rent("2026-11-27"),
        toSavings("refund", "2026-11-26", "振込 カ)ホケン", true),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2026-12-28", amount: -80_000 },
  ]);
});

it("charges rent and expects nothing of a partner who sends its amount each month", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-01", 500_000), deposit("savings", "2026-12-01", 10_000)],
      transactions: [
        rent("2026-09-28"),
        rent("2026-10-27"),
        rent("2026-11-27"),
        toSavings("p09", "2026-09-26", "振込 ヤマダジロウ"),
        toSavings("p10", "2026-10-26", "振込 ヤマダジロウ"),
        toSavings("p11", "2026-11-25", "振込 ヤマダジロウ"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect({ bank: bankEvents(forecast, "bank"), savings: bankEvents(forecast, "savings") }).toEqual({
    bank: [{ kind: "periodic", date: "2026-12-28", amount: -80_000 }],
    savings: [],
  });
  expect(forecast.total.endBalance).toBe(430_000);
});

it("brings no inflow to the bank a transfer reaches once the transfer stops", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 400_000), deposit("savings", "2026-12-04", 10_000)],
      // The transfer ran on 9/3 and 10/5, then stopped.
      transactions: ["2026-09-03", "2026-10-05"].flatMap(bothSides),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(bankEvents(forecast, "savings")).toEqual([]);
});

it("brings no inflow to the bank a transfer reaches after it stopped two months ago", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 300_000), deposit("savings", "2026-12-04", 10_000)],
      transactions: ["2026-09-25", "2026-10-26"].flatMap(bothSides),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(bankEvents(forecast, "savings")).toEqual([]);
});

it("does not credit a transfer whose day passed without it, so a floor breach shows", async () => {
  // The transfer on the 1st stopped after November; December's never came.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        deposit("bank", "2026-12-04", 500_000),
        deposit("savings", "2026-12-04", 100_000),
      ],
      transactions: ["2026-09-01", "2026-10-01", "2026-11-02"].flatMap(bothSides),
      cardWithdrawals: [{ statementMonth: "2026-11", date: "2026-12-10", amount: 30_000 }],
    }),
  );
  await setCardSettlement(db, "card", { bankExternalId: "savings", billing: null });
  await setBalanceFloor(
    db,
    v.parse(balanceFloorInputSchema, {
      scope: "account",
      accountExternalId: "savings",
      floor: 100_000,
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(forecast.banks.find(({ account }) => account.externalId === "savings")).toMatchObject({
    minBalance: 70_000,
    floorBreachDate: "2026-12-10",
  });
});

it("credits a transfer the bank it reaches lists as a plain inflow once", async () => {
  // bank lists a transfer to savings; savings lists an unclassified inflow.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-01", 400_000), deposit("savings", "2026-12-01", 10_000)],
      transactions: ["2026-09-03", "2026-10-05", "2026-11-03"].flatMap((date) => [
        transfer(`out-${date}`, date, -50_000, "savings"),
        {
          externalId: `in-${date}`,
          accountExternalId: "savings",
          date,
          amount: 50_000,
          categoryMajor: "未分類",
          categoryMinor: "未分類",
          description: "フリコミ",
        },
      ]),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect(bankEvents(forecast, "savings")).toEqual([
    { kind: "periodic", date: "2026-12-03", amount: 50_000 },
  ]);
  expect(forecast.total).toMatchObject({ startBalance: 410_000, endBalance: 410_000 });
});

it("takes a transfer whose other side is not set as paying its month", async () => {
  // On the 3rd of each month to securities. December's posted on 12/3 and is
  // in the 12/4 balance, but MoneyForward has not linked its other side.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 100_000)],
      transactions: [
        transfer("t09", "2026-09-03", -30_000, "securities"),
        transfer("t10", "2026-10-05", -30_000, "securities"),
        transfer("t11", "2026-11-03", -30_000, "securities"),
        transfer("t12", "2026-12-03", -30_000, null),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2027-01-04", amount: -30_000 },
  ]);
});

it("moves nothing again for a transfer between banks whose sides are not linked yet", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        deposit("bank", "2026-12-04", 100_000),
        deposit("savings", "2026-12-04", 200_000),
      ],
      transactions: [
        ...["2026-09-03", "2026-10-05", "2026-11-03"].flatMap(bothSides),
        transfer("out-2026-12-03", "2026-12-03", -50_000, null),
        transfer("in-2026-12-03", "2026-12-03", 50_000, null, "savings"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2026-12-31"));

  expect({ bank: bankEvents(forecast, "bank"), savings: bankEvents(forecast, "savings") }).toEqual({
    bank: [],
    savings: [],
  });
});

it("does not charge again a transfer made a few days early", async () => {
  // Usually on the 25th; 10/25 is a Sunday. December's was made on Monday
  // 12/21.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-22", 100_000)],
      transactions: [
        transfer("t09", "2026-09-25", -30_000, "securities"),
        transfer("t10", "2026-10-26", -30_000, "securities"),
        transfer("t11", "2026-11-25", -30_000, "securities"),
        transfer("t12", "2026-12-21", -30_000, "securities"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-22", "2027-01-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2027-01-25", amount: -30_000 },
  ]);
});

function electricBill(externalId: string, date: string) {
  return {
    externalId,
    date,
    amount: -8_000,
    categoryMajor: "水道・光熱費",
    categoryMinor: "電気代",
    description: "デンキ",
  };
}

it("does not charge again a bill debited again after its debit failed", async () => {
  // Due on the 1st; 11/1 is a Sunday. December's debit failed and was taken
  // again (再振替) on 12/8, which the 12/9 balance holds.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-09", 100_000)],
      transactions: [
        electricBill("b09", "2026-09-01"),
        electricBill("b10", "2026-10-01"),
        electricBill("b11", "2026-11-02"),
        electricBill("b12", "2026-12-08"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-09", "2027-01-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2027-01-01", amount: -8_000 },
  ]);
});

it("keeps charging a bill that was once debited again late", async () => {
  // November's debit failed and was taken again on 11/10.
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 100_000)],
      transactions: [
        electricBill("b09", "2026-09-01"),
        electricBill("b10", "2026-10-01"),
        electricBill("b11", "2026-11-10"),
        electricBill("b12", "2026-12-01"),
      ],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2027-01-01", amount: -8_000 },
  ]);
});

function atm(externalId: string, date: string) {
  return {
    externalId,
    date,
    amount: -30_000,
    categoryMajor: "現金・カード",
    categoryMinor: "ATM引き出し",
    description: "ATM",
  };
}

it("does not charge ATM withdrawals made in two of the last three months", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-04", 100_000)],
      transactions: [atm("a10", "2026-10-07"), atm("a11", "2026-11-10")],
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-04", "2027-01-31"));

  expect(bankEvents(forecast, "bank")).toEqual([]);
});

// A transfer of the user's from bank to savings on `date` that neither bank
// lists as one: savings lists it under the sender, who is the user.
function ownMove(date: string, amount: number, inflow: { major: string; minor: string }) {
  return [
    {
      externalId: `out-${date}`,
      date,
      amount: -amount,
      categoryMajor: "未分類",
      categoryMinor: "未分類",
      description: "振込 ヤマダハナコ",
    },
    {
      externalId: `in-${date}`,
      accountExternalId: "savings",
      date,
      amount,
      categoryMajor: inflow.major,
      categoryMinor: inflow.minor,
      description: "振込1 ヤマダハナコ",
    },
  ];
}

for (const inflow of [
  { major: "未分類", minor: "未分類" },
  { major: "収入", minor: "その他入金" },
]) {
  it(`expects no plus from the user's own moves, listed as ${inflow.minor}, and suggests one instead`, async () => {
    // Each month the user moves about the loan's repayment from bank to
    // savings a few days before savings repays it on the 27th.
    await saveScrapeResult(
      db,
      scrapeResult({
        snapshots: [
          deposit("bank", "2026-12-01", 500_000),
          deposit("savings", "2026-12-01", 10_000),
        ],
        transactions: [
          ...ownMove("2026-09-24", 40_000, inflow),
          ...ownMove("2026-10-23", 42_000, inflow),
          ...ownMove("2026-11-25", 40_000, inflow),
          ...["2026-09-28", "2026-10-27", "2026-11-27"].map((date) => ({
            ...repayment(`loan-${date}`, date),
            accountExternalId: "savings",
          })),
        ],
      }),
    );

    const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

    // 2026-12-27 is a Sunday.
    expect({
      bank: bankEvents(forecast, "bank"),
      savings: bankEvents(forecast, "savings"),
    }).toEqual({
      bank: [],
      savings: [{ kind: "loan_repayment", date: "2026-12-28", amount: -38_500 }],
    });
    expect(forecast.suggestions).toEqual([
      {
        destination: { externalId: "savings", name: "Savings", institution: "Other Bank" },
        deadline: "2026-12-27",
        shortfall: 28_500,
        transfers: [
          {
            source: { externalId: "bank", name: "Main", institution: "Test Bank" },
            amount: 28_500,
          },
        ],
        uncovered: 0,
      },
    ]);
  });
}

it("charges a fixed transfer to an account MoneyForward does not know, as a 純金積立", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-01", 100_000)],
      transactions: ["2026-09-28", "2026-10-27", "2026-11-27"].map((date) => ({
        ...transfer(`gold-${date}`, date, -10_000, null),
        description: "口座振替 純金積立",
      })),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2026-12-28", amount: -10_000 },
  ]);
});

it("charges a transfer to securities on its day each month at its largest, though it varies", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("bank", "2026-12-01", 100_000)],
      transactions: [
        transfer("t09", "2026-09-28", -30_000, "securities"),
        transfer("t10", "2026-10-27", -40_000, "securities"),
        transfer("t11", "2026-11-27", -35_000, "securities"),
        // Money moved at will on other days.
        transfer("w09", "2026-09-03", -50_000, "securities"),
        transfer("w11", "2026-11-12", -20_000, "securities"),
      ].map((row) =>
        row.externalId.startsWith("w") ? { ...row, description: "ネット振替" } : row,
      ),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect(bankEvents(forecast, "bank")).toEqual([
    { kind: "periodic", date: "2026-12-28", amount: -40_000 },
  ]);
});

it("expects no plus from the same 振込 each month that is no income, nor from interest", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [deposit("savings", "2026-12-01", 10_000)],
      transactions: ["2026-09-25", "2026-10-26", "2026-11-25"].flatMap((date) => [
        {
          externalId: `in-${date}`,
          accountExternalId: "savings",
          date,
          amount: 50_000,
          categoryMajor: "未分類",
          categoryMinor: "未分類",
          description: "振込 ヤマダジロウ",
        },
        {
          externalId: `interest-${date}`,
          accountExternalId: "savings",
          date,
          amount: 120,
          categoryMajor: "収入",
          categoryMinor: "その他入金",
          description: "利息",
        },
      ]),
    }),
  );

  const forecast = await getCashForecast(db, range("2026-12-01", "2026-12-31"));

  expect(bankEvents(forecast, "savings")).toEqual([]);
});
