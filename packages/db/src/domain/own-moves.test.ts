import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yenSchema, type IsoDate } from "../types.ts";
import { addDays, monthOf } from "./calendar.ts";
import { projectCashFlow, type ScopeProjection } from "./cash-flow.ts";
import { expectedIncomes } from "./income.ts";
import { expectedLoanRepayments } from "./loan-repayment.ts";
import type { BankTransaction } from "./monthly-series.ts";
import { counterpartyOf, ownMoves } from "./own-moves.ts";
import { expectedPeriodicFlows, expectedStandingTransfers } from "./periodic-flow.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

// An unclassified 振込 the user makes to themselves, unless overridden.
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
const asIncome = { categoryMajor: "収入", categoryMinor: "その他入金" };
const asRent = { categoryMajor: "住宅", categoryMinor: "家賃・地代", description: "ヤチン" };
const fromPartner = { description: "振込 ヤマダジロウ" };

function movesOf(transactions: BankTransaction[]) {
  const { rows } = ownMoves(transactions);
  return transactions.map((transaction) => rows.has(transaction));
}

describe("counterpartyOf", () => {
  it("names the other party alike in full-width and half-width, with or without spaces and digits", () => {
    for (const description of [
      "振込 ヤマダハナコ",
      "振込1 ヤマダハナコ",
      "ﾌﾘｺﾐ ﾔﾏﾀﾞ ﾊﾅｺ",
      "定額自動振替 ヤマダ　ハナコ",
      "振込＊ヤマダハナコ（００１）",
    ]) {
      expect(counterpartyOf(description)).toBe("ヤマダハナコ");
    }
    expect(counterpartyOf("定額自動振替")).toBe("");
    expect(counterpartyOf("振込 ヤマダジロウ")).not.toBe(counterpartyOf("振込 ヤマダハナコ"));
  });
});

describe("ownMoves", () => {
  it("takes both sides of a transfer MoneyForward linked to a bank as a move, or one alone", () => {
    const out = row("a", "2026-11-25", -50_000, flagged("b"));
    const inflow = row("b", "2026-11-25", 50_000, flagged("a"));

    expect(ownMoves([out, inflow]).pairs).toEqual([{ outflow: out, inflow }]);
    expect(movesOf([out])).toEqual([true]);
    expect(movesOf([inflow])).toEqual([true]);
  });

  it("takes the other side of a linked transfer, at the bank it links, up to 4 days apart", () => {
    const linked = row("a", "2026-11-27", -50_000, flagged("b"));
    for (const date of ["2026-11-27", "2026-11-30", "2026-12-01"]) {
      const other = row("b", date, 50_000, { description: "フリコミ" });
      expect(ownMoves([linked, other]).pairs).toEqual([{ outflow: linked, inflow: other }]);
    }
    for (const other of [
      row("b", "2026-12-02", 50_000, { description: "フリコミ" }),
      row("b", "2026-11-27", 50_001, { description: "フリコミ" }),
      row("c", "2026-11-27", 50_000, { description: "フリコミ" }),
      // A bill MoneyForward classified is never a move.
      row("b", "2026-11-27", 50_000, { categoryMajor: "保険", categoryMinor: "生命保険" }),
      // Nor a transaction that names someone else.
      row("b", "2026-11-27", 50_000, fromPartner),
    ]) {
      expect(movesOf([linked, other])).toEqual([true, false]);
    }
    // Seen from the bank it reaches, a 振込 to someone else is no side of it.
    const reached = row("b", "2026-11-27", 50_000, flagged("a"));
    const rent = row("a", "2026-11-27", -50_000, { description: "振込 オオヤ" });
    expect(movesOf([reached, rent])).toEqual([true, false]);
  });

  it("takes a party as the user once its moves reached another bank in two months", () => {
    // Each left a on a Friday and reached b, as an income, on the Monday.
    const moves = [
      row("a", "2026-10-23", -50_000),
      row("b", "2026-10-26", 50_000, { ...asIncome, description: "ﾌﾘｺﾐ ﾔﾏﾀﾞ ﾊﾅｺ" }),
      row("a", "2026-11-27", -30_000),
      row("b", "2026-11-30", 30_000, asIncome),
    ];
    // Then a move whose other side is not imported yet.
    const alone = row("a", "2026-12-01", -20_000);

    expect(movesOf([...moves, alone])).toEqual([true, true, true, true, true]);
    expect(ownMoves(moves).pairs).toHaveLength(2);
    // In one month, it may be anyone.
    expect(movesOf(moves.slice(0, 2))).toEqual([false, false]);
  });

  it("takes the party a linked transfer names as the user", () => {
    const linked = row("a", "2026-09-25", -50_000, {
      ...flagged("b"),
      description: "振込 ヤマダハナコ",
    });

    expect(movesOf([linked, row("a", "2026-11-20", -10_000)])).toEqual([true, true]);
  });

  it("never takes a partner who only sends money, nor a bill, for the user", () => {
    for (const month of [["2026-09-25"], ["2026-09-25", "2026-10-26", "2026-11-25"]]) {
      const rows = month.flatMap((date) => [
        row("a", date, -80_000, asRent),
        row("a", date, -50_000, { description: "振込 オオヤ" }),
        row("b", date, 80_000, fromPartner),
        row("c", date, 50_000, fromPartner),
      ]);

      expect(ownMoves(rows).rows.size).toBe(0);
    }
  });

  it("pairs linked sides first, then the closest in date, each once", () => {
    const earlier = ["2026-09-25", "2026-10-26"].flatMap((date) => [
      row("a", date, -10_000),
      row("b", date, 10_000),
    ]);
    const linkedOut = row("a", "2026-11-25", -50_000, flagged("c"));
    const early = row("a", "2026-11-23", -50_000);
    const late = row("a", "2026-11-25", -50_000, { externalId: "late" });
    const toB = row("b", "2026-11-25", 50_000);
    // It reaches c, but its name does not say from whom.
    const toC = row("c", "2026-11-25", 50_000, { description: "フリコミ" });

    for (const order of [
      [early, late, linkedOut, toB, toC],
      [toC, toB, linkedOut, late, early],
    ]) {
      const { pairs } = ownMoves([...earlier, ...order]);
      expect(pairs).toHaveLength(4);
      expect(pairs).toEqual(
        expect.arrayContaining([
          { outflow: linkedOut, inflow: toC },
          { outflow: late, inflow: toB },
        ]),
      );
    }
  });
});

const BANKS = ["a", "b", "c"] as const;

// The forecast of the three banks from today through February, as
// getCashForecast reads it.
function forecast(
  transactions: BankTransaction[],
  today: IsoDate,
  snapshots: Map<string, { balance: number; balanceDate: IsoDate | null }> = new Map(),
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

it("never counts the user's moves as income, though the bank they reach lists them so days later", () => {
  const today = day("2026-12-04");
  for (const moves of [
    // Fridays to Mondays, in two months.
    [
      row("a", "2026-10-23", -50_000),
      row("b", "2026-10-26", 50_000, asIncome),
      row("a", "2026-11-27", -50_000),
      row("b", "2026-11-30", 50_000, asIncome),
    ],
    // Monthly, the first on a weekday and the rest over a weekend.
    [
      row("a", "2026-09-24", -50_000),
      row("b", "2026-09-25", 50_000, asIncome),
      row("a", "2026-10-23", -50_000),
      row("b", "2026-10-26", 50_000, asIncome),
      row("a", "2026-11-27", -50_000),
      row("b", "2026-11-30", 50_000, asIncome),
    ],
  ]) {
    const { total, banks } = forecast(moves, today);

    expect(total).toEqual(forecast([], today).total);
    // At most a standing transfer between the two banks.
    expect(
      banks
        .flatMap(({ events }) => events)
        .filter((event) => event.kind !== "periodic" || event.transferAccountExternalId === null),
    ).toEqual([]);
  }
});

// A linear congruential generator, so every run draws the same histories.
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
const pad = (n: number) => String(n).padStart(2, "0");

// A bank history of a salary, bills, rent, a loan, a fund 積立, a card, a
// partner's transfers, refunds, and the user's own moves: linked transfers,
// unlinked ones that may reach the other bank after a weekend, and a standing
// transfer. Rent, the partner's transfers and refunds often match a move's
// amount, and the partner often sends the rent's amount on its day.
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
  const rent = ownAmount();
  const rentDay = 1 + Math.floor(random() * 28);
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
    push(() => row("a", `${month}-${pad(rentDay)}`, -rent, asRent));
    if (random() < 0.5) push(() => row("b", `${month}-${pad(rentDay)}`, rent, fromPartner));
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
      push(() => row("b", randomDay(month), ownAmount(), fromPartner));
    }
    if (random() < 0.3) {
      push(() =>
        row(random() < 0.5 ? "b" : "c", randomDay(month), ownAmount(), {
          categoryMajor: "収入",
          categoryMinor: "臨時収入",
          description: "振込 カ)ホケン",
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
    // Unlinked, from a to b, reaching b up to four days later, listed as
    // unclassified or as an income.
    for (let i = Math.floor(random() * 3); i > 0; i--) {
      const date = day(randomDay(month));
      const amount = ownAmount();
      const income = random() < 0.5;
      push(() => row("a", date, -amount), true);
      push(
        () => row("b", addDays(date, Math.floor(random() * 5)), amount, income ? asIncome : {}),
        true,
      );
    }
    // A standing transfer from c to b, of which this month's may not have
    // posted yet.
    const standingDate = `${month}-${pad(standingDay)}`;
    if (month !== monthOf(today) || random() < 0.5) {
      push(
        () => row("c", standingDate, -standingAmount, { description: "定額自動振替 ヤマダハナコ" }),
        true,
      );
      push(() => row("b", standingDate, standingAmount), true);
    }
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
    // around what a loan needs, reaching b up to four days later.
    const usual = 30_000 + Math.floor(random() * 50_000);
    const rows = MONTHS.slice(2, 6).flatMap((month) =>
      Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
        const date = day(`${month}-${pad(1 + Math.floor(random() * 28))}`);
        const amount = Math.round(usual * (0.8 + 0.4 * random()));
        return [
          row("a", date, -amount),
          row("b", addDays(date, Math.floor(random() * 5)), amount, asIncome),
        ];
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

it("never takes a monthly 振込 for a move because a partner's transfer matches it", () => {
  // A monthly 振込 out of a and a partner's monthly transfer into b, of
  // amounts and days that often match.
  const random = seeded(3);
  const runs = 2000;
  let dropped = 0;
  for (let run = 0; run < runs; run++) {
    const rentDay = 1 + Math.floor(random() * 5);
    const partnerDay = 1 + Math.floor(random() * 5);
    const rent = 10_000 * (5 + Math.floor(random() * 3));
    const partner = 10_000 * (5 + Math.floor(random() * 3));
    const rows = MONTHS.slice(2, 6).flatMap((month) => [
      row("a", `${month}-${pad(rentDay)}`, -rent, { description: "振込 オオヤ" }),
      row("b", `${month}-${pad(partnerDay)}`, partner, fromPartner),
    ]);
    const flows = expectedPeriodicFlows({
      today: day("2026-12-01"),
      to: day("2027-01-31"),
      transactions: rows,
    });
    if (!flows.some(({ accountExternalId }) => accountExternalId === "a")) dropped++;
  }

  expect(dropped).toBe(0);
}, 120_000);

it("finds no move among a bank's spending and a partner's transfers", () => {
  const random = seeded(9);
  const runs = 2000;
  let found = 0;
  for (let run = 0; run < runs; run++) {
    const rows = MONTHS.slice(0, 6).flatMap((month) => [
      ...Array.from({ length: 2 + Math.floor(random() * 6) }, () =>
        row(
          "a",
          `${month}-${pad(1 + Math.floor(random() * 28))}`,
          -(1_000 * (1 + Math.floor(random() * 20))),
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
          1_000 * (1 + Math.floor(random() * 20)),
          fromPartner,
        ),
      ),
    ]);
    if (ownMoves(rows).rows.size > 0) found++;
  }

  expect(found).toBe(0);
}, 120_000);
