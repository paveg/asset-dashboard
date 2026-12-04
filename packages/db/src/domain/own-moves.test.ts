import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yenSchema, type IsoDate } from "../types.ts";
import { addDays, monthOf } from "./calendar.ts";
import { projectCashFlow, type ScopeProjection } from "./cash-flow.ts";
import { expectedIncomes } from "./income.ts";
import { expectedLoanRepayments } from "./loan-repayment.ts";
import type { BankTransaction } from "./monthly-series.ts";
import { ownMoves } from "./own-moves.ts";
import { expectedPeriodicFlows, expectedStandingTransfers } from "./periodic-flow.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

function row(
  accountExternalId: string,
  date: string,
  amount: number,
  overrides: Partial<BankTransaction> = {},
): BankTransaction {
  return {
    externalId: `${accountExternalId} ${date} ${amount}`,
    accountExternalId,
    date: day(date),
    amount: yen(amount),
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    description: amount < 0 ? "振込 ヤマダハナコ" : "振込1 ヤマダハナコ",
    isTransfer: false,
    counterpart: null,
    ...overrides,
  };
}

const toBank = (externalId: string) => ({ externalId, type: "bank" as const });
const flagged = (other: string): Partial<BankTransaction> => ({
  categoryMajor: "振替",
  categoryMinor: null,
  description: "振替",
  isTransfer: true,
  counterpart: toBank(other),
});

function movesOf(transactions: BankTransaction[]) {
  const { rows } = ownMoves(transactions);
  return transactions.map((transaction) => rows.has(transaction));
}

describe("ownMoves", () => {
  it("takes both sides of a transfer MoneyForward linked to a bank as a move, or one alone", () => {
    const out = row("a", "2026-11-25", -50_000, flagged("b"));
    const inflow = row("b", "2026-11-25", 50_000, flagged("a"));

    expect(ownMoves([out, inflow]).pairs).toEqual([{ outflow: out, inflow }]);
    expect(movesOf([out])).toEqual([true]);
    expect(movesOf([inflow])).toEqual([true]);
  });

  it("pairs an outflow and an inflow of two banks of one amount up to two days apart", () => {
    for (const date of ["2026-11-23", "2026-11-25", "2026-11-27"]) {
      expect(movesOf([row("a", "2026-11-25", -50_000), row("b", date, 50_000)])).toEqual([
        true,
        true,
      ]);
    }
    for (const inflow of [
      row("b", "2026-11-22", 50_000),
      row("b", "2026-11-28", 50_000),
      row("b", "2026-11-25", 50_001),
      row("a", "2026-11-25", 50_000),
    ]) {
      expect(movesOf([row("a", "2026-11-25", -50_000), inflow])).toEqual([false, false]);
    }
  });

  it("pairs no loan payment, card withdrawal, or transfer to a card or securities", () => {
    for (const outflow of [
      { categoryMajor: "自動車", categoryMinor: "自動車ローン" },
      { categoryMajor: "現金・カード", categoryMinor: "カード引き落とし" },
      { isTransfer: true, counterpart: { externalId: "card", type: "card" as const } },
      { isTransfer: true, counterpart: { externalId: "nisa", type: "securities" as const } },
    ]) {
      expect(
        movesOf([row("a", "2026-11-25", -50_000, outflow), row("b", "2026-11-25", 50_000)]),
      ).toEqual([false, false]);
    }
    // Nor an inflow from securities.
    expect(
      movesOf([
        row("a", "2026-11-25", -50_000),
        row("b", "2026-11-25", 50_000, {
          isTransfer: true,
          counterpart: { externalId: "nisa", type: "securities" },
        }),
      ]),
    ).toEqual([false, false]);
  });

  it("pairs a side linked to a bank only with that bank, and linked sides first", () => {
    const linkedOut = row("a", "2026-11-25", -50_000, flagged("c"));
    // An unlinked outflow of a that could pair with c's linked inflow, as
    // close in date, and first by name.
    const unlinkedOut = row("a", "2026-11-25", -50_000, { description: "ネット振込" });
    const toB = row("b", "2026-11-26", 50_000);
    const toC = row("c", "2026-11-25", 50_000, flagged("a"));

    for (const order of [
      [unlinkedOut, linkedOut, toB, toC],
      [toC, toB, linkedOut, unlinkedOut],
    ]) {
      expect(ownMoves(order).pairs).toEqual(
        expect.arrayContaining([
          { outflow: linkedOut, inflow: toC },
          { outflow: unlinkedOut, inflow: toB },
        ]),
      );
    }
  });

  it("pairs the closest sides in date, each once", () => {
    const early = row("a", "2026-11-23", -50_000);
    const late = row("a", "2026-11-25", -50_000);
    const inflow = row("b", "2026-11-25", 50_000);

    for (const order of [
      [early, late, inflow],
      [inflow, late, early],
    ]) {
      expect(ownMoves(order).pairs).toEqual([{ outflow: late, inflow }]);
    }
  });

  it("takes an inflow named like the inflows its bank mostly received as moves as one", () => {
    const paired = [
      row("a", "2026-09-25", -50_000),
      row("b", "2026-09-25", 50_000),
      row("a", "2026-10-26", -60_000),
      row("b", "2026-10-26", 60_000),
    ];
    // Its outflow left three days before.
    const late = [row("a", "2026-11-22", -40_000), row("b", "2026-11-25", 40_000)];

    expect(movesOf([...paired, ...late])).toEqual([true, true, true, true, false, true]);
    // An inflow named like the moves less often than not stays an inflow.
    const partner = ["2026-09-10", "2026-10-09", "2026-11-10"].map((date) =>
      row("b", date, 30_000),
    );
    expect(movesOf([...paired.slice(0, 2), ...partner])).toEqual([true, true, false, false, false]);
  });
});

// A linear congruential generator, so every run draws the same histories.
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const BANKS = ["a", "b", "c"] as const;
const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
const pad = (n: number) => String(n).padStart(2, "0");

// The forecast of the three banks from today through February, as
// getCashForecast reads it.
function forecast(
  transactions: BankTransaction[],
  today: IsoDate,
  snapshots: Map<string, { balance: number; balanceDate: IsoDate | null }>,
) {
  const range = { today, to: day("2027-02-28"), transactions };
  const loans = expectedLoanRepayments(range);
  const incomes = expectedIncomes(range);
  return projectCashFlow({
    from: today,
    to: range.to,
    totalFloor: yen(0),
    banks: BANKS.map((externalId) => ({
      account: { externalId, name: externalId, institution: "Test" },
      balance: yen(snapshots.get(externalId)?.balance ?? 0),
      balanceDate: snapshots.get(externalId)?.balanceDate ?? null,
      floor: yen(0),
      recurringFlows: [],
      manualFlows: [],
      loanRepayments: loans.filter((loan) => loan.accountExternalId === externalId),
      incomes: incomes.filter((income) => income.accountExternalId === externalId),
    })),
    cardWithdrawals: [],
    periodicFlows: expectedPeriodicFlows(range),
    standingTransfers: expectedStandingTransfers(range),
  });
}

// The total at the end of each day it changes.
function dailyBalances(total: ScopeProjection) {
  return Object.fromEntries(total.events.map(({ date, balanceAfter }) => [date, balanceAfter]));
}

// A bank history of a salary, bills, a loan, a fund 積立, a card, a partner's
// transfers, and the user's own moves of amounts no other flow takes: linked
// transfers, unlinked pairs, and a standing transfer.
function history(random: () => number, today: IsoDate) {
  const rows: BankTransaction[] = [];
  const own = new Set<BankTransaction>();
  const randomDay = (month: string) => `${month}-${pad(1 + Math.floor(random() * 28))}`;
  const ownAmount = () => 10_000 * (1 + Math.floor(random() * 9)) + 5_000;
  const push = (rowOf: () => BankTransaction, isOwn = false) => {
    const transaction = rowOf();
    if (today < transaction.date) return;
    rows.push(transaction);
    if (isOwn) own.add(transaction);
  };
  const payday = 1 + Math.floor(random() * 28);
  const standingDay = 1 + Math.floor(random() * 28);
  const standingAmount = ownAmount();
  for (const month of MONTHS) {
    if (random() < 0.9) {
      push(() =>
        row("a", `${month}-${pad(payday)}`, 250_000 + Math.floor(random() * 100_000), {
          categoryMajor: "収入",
          categoryMinor: "給与",
          description: "給与",
        }),
      );
    }
    push(() =>
      row("a", `${month}-15`, -(2_001 + Math.floor(random() * 5_000)), {
        categoryMajor: "水道・光熱費",
        categoryMinor: "水道代",
        description: "水道",
      }),
    );
    push(() =>
      row("a", `${month}-10`, -(5_001 + Math.floor(random() * 90_000)), {
        categoryMajor: "現金・カード",
        categoryMinor: "カード引き落とし",
        description: "カード",
      }),
    );
    push(() =>
      row("a", `${month}-27`, -30_000, {
        categoryMajor: "振替",
        categoryMinor: null,
        description: "投信積立",
        isTransfer: true,
        counterpart: { externalId: "nisa", type: "securities" },
      }),
    );
    push(() =>
      row("b", `${month}-27`, -38_500, {
        categoryMajor: "自動車",
        categoryMinor: "自動車ローン",
        description: "オートローン",
      }),
    );
    push(() =>
      row("b", `${month}-05`, -1_490, {
        categoryMajor: "通信費",
        categoryMinor: "情報サービス",
        description: "動画配信",
      }),
    );
    for (let i = Math.floor(random() * 3); i > 0; i--) {
      push(() =>
        row("b", randomDay(month), 10_000 * (1 + Math.floor(random() * 9)), {
          description: "振込 ヤマダジロウ",
        }),
      );
    }
    // The user's moves: linked a to c or back, of which a side may not be
    // imported yet.
    for (let i = Math.floor(random() * 2); i > 0; i--) {
      const [from, to] = random() < 0.5 ? (["a", "c"] as const) : (["c", "a"] as const);
      const date = randomDay(month);
      const amount = ownAmount();
      if (random() < 0.9) push(() => row(from, date, -amount, flagged(to)), true);
      if (random() < 0.9) push(() => row(to, date, amount, flagged(from)), true);
    }
    // Unlinked, from a to b, reaching b up to two days later, listed as
    // unclassified or as an income.
    for (let i = Math.floor(random() * 3); i > 0; i--) {
      const date = day(randomDay(month));
      const amount = ownAmount();
      const income = random() < 0.5;
      push(() => row("a", date, -amount), true);
      push(
        () =>
          row(
            "b",
            addDays(date, Math.floor(random() * 3)),
            amount,
            income ? { categoryMajor: "収入", categoryMinor: "その他入金" } : {},
          ),
        true,
      );
    }
    // A standing transfer from c to b, of which this month's may have posted
    // at one bank only.
    const standingDate = `${month}-${pad(standingDay)}`;
    const thisMonth = month === monthOf(today);
    if (!thisMonth || random() < 0.5) {
      push(() => row("c", standingDate, -standingAmount, { description: "定額自動振替" }), true);
    }
    if (!thisMonth || random() < 0.5) push(() => row("b", standingDate, standingAmount), true);
  }
  return { rows, own };
}

it("never changes the total by the user's own moves, only the banks they move between", () => {
  const random = seeded(5);
  const differing: string[] = [];
  let standingRuns = 0;
  for (let run = 0; run < 500; run++) {
    const today = addDays(day("2026-12-01"), Math.floor(random() * 31));
    const { rows, own } = history(random, today);
    const snapshots = new Map(
      BANKS.map((bank) => [
        bank,
        {
          balance: Math.floor(random() * 1_000_000),
          balanceDate: random() < 0.1 ? null : addDays(today, -Math.floor(random() * 4)),
        },
      ]),
    );

    const withMoves = forecast(rows, today, snapshots);
    const withoutMoves = forecast(
      rows.filter((transaction) => !own.has(transaction)),
      today,
      snapshots,
    );
    if (
      withMoves.banks.some(({ events }) =>
        events.some(
          (event) => event.kind === "periodic" && event.transferAccountExternalId !== null,
        ),
      )
    ) {
      standingRuns++;
    }
    const totals = [withMoves, withoutMoves].map(({ total }) => ({
      endBalance: total.endBalance,
      days: dailyBalances(total),
      total,
    }));
    if (JSON.stringify(totals[0]) !== JSON.stringify(totals[1])) differing.push(today);
  }

  expect(differing).toEqual([]);
  // The histories hold standing transfers the banks show moving.
  expect(standingRuns).toBeGreaterThan(100);
}, 120_000);

it("expects nothing from moves the user makes at will between their banks", () => {
  const random = seeded(7);
  const runs = 1000;
  let expectedRuns = 0;
  for (let run = 0; run < runs; run++) {
    // One to three moves a month from a to b, on random days, of amounts
    // around what a loan needs, reaching b up to two days later.
    const usual = 30_000 + Math.floor(random() * 50_000);
    const rows = MONTHS.slice(2, 6).flatMap((month) =>
      Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
        const date = day(`${month}-${pad(1 + Math.floor(random() * 28))}`);
        const amount = Math.round(usual * (0.8 + 0.4 * random()));
        return [row("a", date, -amount), row("b", addDays(date, Math.floor(random() * 3)), amount)];
      }).flat(),
    );
    const range = { today: day("2026-12-01"), to: day("2027-01-31"), transactions: rows };
    if (
      expectedPeriodicFlows(range).length +
        expectedIncomes(range).length +
        expectedStandingTransfers(range).length >
      0
    ) {
      expectedRuns++;
    }
  }

  expect(expectedRuns).toBe(0);
}, 120_000);

it("takes hardly any recurring flows of two banks that match by chance for a move", () => {
  // A monthly round 振込 out of a and a partner's monthly round transfer into
  // b, of independent amounts and days, pair only when they match in amount
  // and fall within two days, about 1 run in 11 times 5 in 28: the 振込 is
  // then not expected.
  const random = seeded(3);
  const runs = 2000;
  let dropped = 0;
  for (let run = 0; run < runs; run++) {
    const rentDay = 1 + Math.floor(random() * 28);
    const partnerDay = 1 + Math.floor(random() * 28);
    const rent = 10_000 * (5 + Math.floor(random() * 11));
    const partner = 10_000 * (5 + Math.floor(random() * 11));
    const rows = MONTHS.slice(2, 6).flatMap((month) => [
      row("a", `${month}-${pad(rentDay)}`, -rent, { description: "振込 オオヤ" }),
      row("b", `${month}-${pad(partnerDay)}`, partner, { description: "振込 ヤマダジロウ" }),
    ]);
    const flows = expectedPeriodicFlows({
      today: day("2026-12-01"),
      to: day("2027-01-31"),
      transactions: rows,
    });
    if (!flows.some(({ accountExternalId }) => accountExternalId === "a")) dropped++;
  }

  expect(dropped).toBeLessThanOrEqual(runs / 50);
}, 120_000);

it("finds no move among flows of two banks in amounts other than round ones", () => {
  const random = seeded(9);
  const runs = 2000;
  let found = 0;
  for (let run = 0; run < runs; run++) {
    const rows = MONTHS.slice(0, 6).flatMap((month) => [
      ...Array.from({ length: 2 + Math.floor(random() * 6) }, () =>
        row(
          "a",
          `${month}-${pad(1 + Math.floor(random() * 28))}`,
          -(500 + Math.floor(random() * 20_000)),
          {
            categoryMajor: "食費",
            categoryMinor: "食料品",
            description: "デビット",
          },
        ),
      ),
      ...Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
        row(
          "b",
          `${month}-${pad(1 + Math.floor(random() * 28))}`,
          5_000 + Math.floor(random() * 90_000),
          {
            description: "振込 ヤマダジロウ",
          },
        ),
      ),
    ]);
    if (ownMoves(rows).rows.size > 0) found++;
  }

  expect(found).toBeLessThanOrEqual(runs / 100);
}, 120_000);
