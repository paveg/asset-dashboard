import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema } from "../types.ts";
import {
  projectCashFlow,
  suggestTransfers,
  type BankInput,
  type CardWithdrawal,
  type CashFlowInput,
  type CashFlowProjection,
} from "./cash-flow.ts";
import type { LoanRepayment } from "./loan-repayment.ts";
import type { ExpectedPeriodicFlow, ExpectedStandingTransfer } from "./periodic-flow.ts";

const yen = (amount: number) => v.parse(yenSchema, amount);
const day = (date: string) => v.parse(isoDateSchema, date);
const month = (value: string) => v.parse(yearMonthSchema, value);
const account = (externalId: string) => ({ externalId, name: externalId, institution: "Test" });
const salaryHistory = {
  months: 3,
  first: day("2026-09-25"),
  last: day("2026-11-25"),
  least: yen(300_000),
  most: yen(300_000),
  payments: ["salary-09", "salary-10", "salary-11"],
};

function bank(
  externalId: string,
  balance: number,
  {
    balanceDate = "2026-11-30",
    floor = 0,
    recurring = [],
    manual = [],
    incomes = [],
  }: {
    balanceDate?: string | null;
    floor?: number;
    recurring?: { id: number; dayOfMonth: number; amount: number; active?: boolean }[];
    manual?: { id: number; date: string; amount: number }[];
    incomes?: { date: string; amount: number }[];
  } = {},
): BankInput {
  return {
    account: account(externalId),
    balance: yen(balance),
    balanceDate: balanceDate === null ? null : day(balanceDate),
    floor: yen(floor),
    recurringFlows: recurring.map((flow) => ({
      id: flow.id,
      dayOfMonth: flow.dayOfMonth,
      amount: yen(flow.amount),
      description: `recurring-${flow.id}`,
      active: flow.active ?? true,
    })),
    manualFlows: manual.map((flow) => ({
      id: flow.id,
      date: day(flow.date),
      amount: yen(flow.amount),
      description: `manual-${flow.id}`,
    })),
    loanRepayments: [],
    incomes: incomes.map((income) => ({
      accountExternalId: externalId,
      description: "給与",
      categoryMinor: "給与",
      date: day(income.date),
      amount: yen(income.amount),
      history: salaryHistory,
    })),
  };
}

function withdrawal(
  card: string,
  settlementBankExternalId: string | null,
  date: string,
  amount: number,
  kind: "confirmed" | "unconfirmed" = "confirmed",
): CardWithdrawal {
  return {
    card: account(card),
    settlementBankExternalId,
    statementMonth: month(date.slice(0, 7)),
    date: day(date),
    amount: yen(amount),
    basis: { kind },
  };
}

function december(
  banks: BankInput[],
  {
    cardWithdrawals = [],
    periodicFlows = [],
    standingTransfers = [],
    totalFloor = 0,
  }: {
    cardWithdrawals?: CardWithdrawal[];
    periodicFlows?: ExpectedPeriodicFlow[];
    standingTransfers?: ExpectedStandingTransfer[];
    totalFloor?: number;
  } = {},
): CashFlowInput {
  return {
    from: day("2026-12-01"),
    to: day("2026-12-31"),
    totalFloor: yen(totalFloor),
    banks,
    cardWithdrawals,
    periodicFlows,
    standingTransfers,
  };
}

describe("projectCashFlow", () => {
  it("walks a bank's balance through its card withdrawal and salary", () => {
    const projection = projectCashFlow(
      december(
        [
          bank("a", 488_600, {
            floor: 100_000,
            recurring: [{ id: 1, dayOfMonth: 25, amount: 320_000 }],
          }),
        ],
        { cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400, "unconfirmed")] },
      ),
    );

    expect(projection.banks).toEqual([
      {
        account: account("a"),
        balanceDate: "2026-11-30",
        effectiveFrom: "2026-12-01",
        startBalance: 488_600,
        endBalance: 368_200,
        minBalance: 48_200,
        minDate: "2026-12-10",
        floor: 100_000,
        floorBreachDate: "2026-12-10",
        events: [
          {
            kind: "card_withdrawal",
            card: account("card"),
            statementMonth: "2026-12",
            basis: { kind: "unconfirmed" },
            date: "2026-12-10",
            accountExternalId: "a",
            amount: -440_400,
            description: "card",
            balanceAfter: 48_200,
          },
          {
            kind: "recurring",
            recurringFlowId: 1,
            date: "2026-12-25",
            accountExternalId: "a",
            amount: 320_000,
            description: "recurring-1",
            balanceAfter: 368_200,
          },
        ],
      },
    ]);
    expect(projection.unmappedCards).toEqual([]);
  });

  it("counts flows on the first day and ignores flows outside the range", () => {
    const { banks } = projectCashFlow(
      december([
        bank("a", 100_000, {
          manual: [
            { id: 1, date: "2026-11-30", amount: -1_000 },
            { id: 2, date: "2026-12-01", amount: -2_000 },
            { id: 3, date: "2026-12-31", amount: -3_000 },
            { id: 4, date: "2027-01-01", amount: -4_000 },
          ],
        }),
      ]),
    );

    expect(banks[0]?.events.map((event) => event.date)).toEqual(["2026-12-01", "2026-12-31"]);
    expect(banks[0]?.endBalance).toBe(95_000);
  });

  it("moves a recurring flow on day 31 to the last day of shorter months", () => {
    const { banks } = projectCashFlow({
      ...december([
        bank("a", 0, { balanceDate: null, recurring: [{ id: 1, dayOfMonth: 31, amount: 1_000 }] }),
      ]),
      from: day("2026-11-01"),
      to: day("2027-03-15"),
    });
    const leapYear = projectCashFlow({
      ...december([bank("a", 0, { recurring: [{ id: 1, dayOfMonth: 31, amount: 1_000 }] })]),
      from: day("2028-02-01"),
      to: day("2028-02-29"),
    });

    expect(banks[0]?.events.map((event) => event.date)).toEqual([
      "2026-11-30",
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
    expect(leapYear.banks[0]?.events.map((event) => event.date)).toEqual(["2028-02-29"]);
  });

  it("skips inactive recurring flows", () => {
    const { banks } = projectCashFlow(
      december([
        bank("a", 0, {
          recurring: [
            { id: 1, dayOfMonth: 5, amount: -1_000, active: false },
            { id: 2, dayOfMonth: 6, amount: -2_000 },
          ],
        }),
      ]),
    );

    expect(banks[0]?.events.map((event) => event.amount)).toEqual([-2_000]);
  });

  it("applies the outflows of a day before its inflows", () => {
    const { banks } = projectCashFlow(
      december(
        [
          bank("a", 10_000, {
            recurring: [{ id: 1, dayOfMonth: 5, amount: -20_000 }],
            manual: [{ id: 2, date: "2026-12-05", amount: 300_000 }],
          }),
        ],
        { cardWithdrawals: [withdrawal("card", "a", "2026-12-05", 50_000)] },
      ),
    );

    expect(
      banks[0]?.events.map(({ kind, amount, balanceAfter }) => ({ kind, amount, balanceAfter })),
    ).toEqual([
      { kind: "card_withdrawal", amount: -50_000, balanceAfter: -40_000 },
      { kind: "recurring", amount: -20_000, balanceAfter: -60_000 },
      { kind: "manual", amount: 300_000, balanceAfter: 240_000 },
    ]);
    expect(banks[0]).toMatchObject({ minBalance: -60_000, minDate: "2026-12-05" });
  });

  it("lists a card without a settlement bank as unmapped and charges it to the total only", () => {
    const projection = projectCashFlow(
      december([bank("a", 100_000)], {
        cardWithdrawals: [
          withdrawal("orphan", null, "2026-12-27", 30_000, "unconfirmed"),
          withdrawal("orphan", null, "2026-12-10", 20_000),
          withdrawal("orphan", null, "2027-01-10", 10_000),
          withdrawal("orphan", null, "2026-11-30", 5_000),
        ],
      }),
    );

    expect(projection.unmappedCards).toEqual([
      {
        card: account("orphan"),
        withdrawals: [
          {
            statementMonth: "2026-12",
            date: "2026-12-10",
            amount: 20_000,
            basis: { kind: "confirmed" },
          },
          {
            statementMonth: "2026-12",
            date: "2026-12-27",
            amount: 30_000,
            basis: { kind: "unconfirmed" },
          },
        ],
      },
    ]);
    expect(projection.banks[0]?.events).toEqual([]);
    expect(projection.banks[0]?.endBalance).toBe(100_000);
    expect(
      projection.total.events.map(({ date, accountExternalId, amount, balanceAfter }) => ({
        date,
        accountExternalId,
        amount,
        balanceAfter,
      })),
    ).toEqual([
      { date: "2026-12-10", accountExternalId: null, amount: -20_000, balanceAfter: 80_000 },
      { date: "2026-12-27", accountExternalId: null, amount: -30_000, balanceAfter: 50_000 },
    ]);
  });

  it("projects the total of all banks against the total floor", () => {
    const { total, banks } = projectCashFlow(
      december(
        [
          bank("a", 200_000, {
            floor: 50_000,
            manual: [{ id: 1, date: "2026-12-20", amount: -100_000 }],
          }),
          bank("b", 150_000, { floor: 200_000 }),
        ],
        { cardWithdrawals: [withdrawal("card", "b", "2026-12-10", 60_000)], totalFloor: 250_000 },
      ),
    );

    expect(total).toMatchObject({
      startBalance: 350_000,
      endBalance: 190_000,
      minBalance: 190_000,
      minDate: "2026-12-20",
      floor: 250_000,
      floorBreachDate: "2026-12-20",
    });
    expect(
      total.events.map(({ accountExternalId, balanceAfter }) => ({
        accountExternalId,
        balanceAfter,
      })),
    ).toEqual([
      { accountExternalId: "b", balanceAfter: 290_000 },
      { accountExternalId: "a", balanceAfter: 190_000 },
    ]);
    expect(banks.map(({ floor, floorBreachDate }) => ({ floor, floorBreachDate }))).toEqual([
      { floor: 50_000, floorBreachDate: null },
      { floor: 200_000, floorBreachDate: "2026-12-01" },
    ]);
  });
});

describe("projectCashFlow from the snapshot date", () => {
  it("treats the flows on the snapshot date as already in the balance", () => {
    // The 12-25 snapshot already holds that morning's salary and card withdrawal.
    const { banks } = projectCashFlow({
      ...december(
        [
          bank("a", 420_000, {
            balanceDate: "2026-12-25",
            recurring: [{ id: 1, dayOfMonth: 25, amount: 320_000 }],
          }),
        ],
        { cardWithdrawals: [withdrawal("card", "a", "2026-12-25", 50_000)] },
      ),
      from: day("2026-12-25"),
    });

    expect(banks[0]).toMatchObject({
      effectiveFrom: "2026-12-25",
      startBalance: 420_000,
      endBalance: 420_000,
      events: [],
    });
  });

  it("starts on the snapshot date when the range starts before it", () => {
    // The 12-12 snapshot already reflects the 12-10 withdrawal.
    const { banks } = projectCashFlow(
      december([bank("a", 48_200, { balanceDate: "2026-12-12", floor: 100_000 })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400)],
      }),
    );

    expect(banks[0]).toMatchObject({
      effectiveFrom: "2026-12-12",
      startBalance: 48_200,
      minBalance: 48_200,
      minDate: "2026-12-12",
      floorBreachDate: "2026-12-12",
      events: [],
    });
  });

  it("applies the flows between the snapshot and the range start to the starting balance", () => {
    const { banks } = projectCashFlow({
      ...december([bank("a", 488_600, { floor: 100_000 })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400)],
      }),
      from: day("2026-12-15"),
    });

    expect(banks[0]).toMatchObject({
      effectiveFrom: "2026-12-15",
      startBalance: 48_200,
      minBalance: 48_200,
      floorBreachDate: "2026-12-15",
      events: [],
    });
  });

  it("ends a range that closes on the snapshot date at the snapshot balance", () => {
    const { banks } = projectCashFlow({
      ...december([bank("a", 488_600, { floor: 100_000 })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-11-10", 398_200)],
      }),
      from: day("2026-11-01"),
      to: day("2026-11-30"),
    });

    expect(banks[0]).toMatchObject({
      effectiveFrom: "2026-11-30",
      startBalance: 488_600,
      endBalance: 488_600,
      floorBreachDate: null,
      events: [],
    });
  });

  it("starts the total on the latest snapshot date of its banks", () => {
    const { total, banks } = projectCashFlow(
      december(
        [
          bank("a", 200_000, { manual: [{ id: 1, date: "2026-12-20", amount: -10_000 }] }),
          bank("b", 100_000, {
            balanceDate: "2026-12-05",
            manual: [
              { id: 2, date: "2026-12-05", amount: -5_000 },
              { id: 3, date: "2026-12-06", amount: -20_000 },
            ],
          }),
        ],
        { cardWithdrawals: [withdrawal("card", "a", "2026-12-03", 50_000)] },
      ),
    );

    expect(
      banks.map(({ effectiveFrom, startBalance, endBalance }) => ({
        effectiveFrom,
        startBalance,
        endBalance,
      })),
    ).toEqual([
      { effectiveFrom: "2026-12-01", startBalance: 200_000, endBalance: 140_000 },
      { effectiveFrom: "2026-12-05", startBalance: 100_000, endBalance: 80_000 },
    ]);
    expect(total).toMatchObject({
      effectiveFrom: "2026-12-05",
      startBalance: 250_000,
      endBalance: 220_000,
    });
    expect(total.events.map((event) => event.date)).toEqual(["2026-12-06", "2026-12-20"]);
  });

  it("drops an expected income dated on or before the snapshot date", () => {
    // The 12-25 snapshot came without that day's salary, so it is not assumed.
    const { banks } = projectCashFlow({
      ...december([
        bank("a", 100_000, {
          balanceDate: "2026-12-25",
          incomes: [
            { date: "2026-12-25", amount: 300_000 },
            { date: "2026-12-26", amount: 20_000 },
          ],
        }),
      ]),
      from: day("2026-12-25"),
    });

    expect(banks[0]?.events).toEqual([
      {
        kind: "income",
        accountExternalId: "a",
        categoryMinor: "給与",
        history: salaryHistory,
        date: "2026-12-26",
        amount: 20_000,
        description: "給与",
        balanceAfter: 120_000,
      },
    ]);
  });
});

describe("projectCashFlow with an expected income", () => {
  const salary = { date: "2026-12-25", amount: 300_000 };

  it("keeps a bank above its floor when the salary arrives before the withdrawal", () => {
    const projection = projectCashFlow(
      december([bank("a", 150_000, { floor: 100_000, incomes: [salary] })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-28", 200_000)],
      }),
    );

    expect(projection.banks[0]).toMatchObject({
      minBalance: 150_000,
      floorBreachDate: null,
      endBalance: 250_000,
    });
    expect(suggestTransfers(projection)).toEqual([]);
  });

  it("charges a withdrawal on payday before the salary", () => {
    const projection = projectCashFlow(
      december([bank("a", 150_000, { floor: 100_000, incomes: [salary] })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-25", 200_000)],
      }),
    );

    expect(projection.banks[0]).toMatchObject({
      minBalance: -50_000,
      floorBreachDate: "2026-12-25",
      endBalance: 250_000,
    });
  });
});

const historyOf = (amount: number) => ({
  months: 3,
  first: day("2026-09-15"),
  last: day("2026-11-16"),
  least: yen(Math.abs(amount)),
  most: yen(Math.abs(amount)),
  payments: ["flow-09", "flow-10", "flow-11"],
});

function periodic(accountExternalId: string, date: string, amount: number): ExpectedPeriodicFlow {
  return {
    accountExternalId,
    description: "水道代",
    categoryMinor: "水道代",
    date: day(date),
    amount: yen(amount),
    history: historyOf(amount),
  };
}

// A standing transfer of `amount` from `source` to `destination` on `date`,
// pending on both sides unless `pending` says otherwise.
function standing(
  source: string,
  destination: string,
  date: string,
  amount: number,
  pending: ExpectedStandingTransfer["pending"] = "both",
): ExpectedStandingTransfer {
  return {
    source: { accountExternalId: source, description: "定額自動振替", categoryMinor: "振替" },
    destination: { accountExternalId: destination, description: "振込1", categoryMinor: "未分類" },
    date: day(date),
    amount: yen(amount),
    pending,
    history: historyOf(amount),
  };
}

// A standing transfer of 50,000 from a to b on 12/1 still to post on one
// side, with the banks' snapshots on balanceDates.
function sides(pending: "source" | "destination", balanceDates: { a: string; b: string }) {
  return projectCashFlow(
    december(
      [
        bank("a", 300_000, { balanceDate: balanceDates.a }),
        bank("b", 10_000, { balanceDate: balanceDates.b }),
      ],
      { standingTransfers: [standing("a", "b", "2026-12-01", 50_000, pending)] },
    ),
  );
}

function sideEvents({ banks }: CashFlowProjection) {
  return banks.map(({ events }) => events.map(({ date, amount }) => ({ date, amount })));
}

describe("projectCashFlow with a periodic flow", () => {
  it("charges a bill to its bank", () => {
    const { banks } = projectCashFlow(
      december([bank("a", 100_000)], { periodicFlows: [periodic("a", "2026-12-15", -3_375)] }),
    );

    expect(banks[0]?.events).toEqual([
      {
        kind: "periodic",
        accountExternalId: "a",
        transferAccountExternalId: null,
        categoryMinor: "水道代",
        history: periodic("a", "2026-12-15", -3_375).history,
        date: "2026-12-15",
        amount: -3_375,
        description: "水道代",
        balanceAfter: 96_625,
      },
    ]);
  });

  it("moves a standing transfer out of one bank and into the other, and leaves the total be", () => {
    const projection = projectCashFlow(
      december([bank("a", 300_000), bank("b", 10_000, { floor: 30_000 })], {
        standingTransfers: [standing("a", "b", "2026-12-25", 50_000)],
        totalFloor: 305_000,
      }),
    );
    const [a, b] = projection.banks;

    expect(a?.events).toEqual([
      {
        kind: "periodic",
        accountExternalId: "a",
        transferAccountExternalId: "b",
        categoryMinor: "振替",
        history: historyOf(50_000),
        date: "2026-12-25",
        amount: -50_000,
        description: "定額自動振替",
        balanceAfter: 250_000,
      },
    ]);
    expect(b?.events).toEqual([
      {
        kind: "periodic",
        accountExternalId: "b",
        transferAccountExternalId: "a",
        categoryMinor: "未分類",
        history: historyOf(50_000),
        date: "2026-12-25",
        amount: 50_000,
        description: "振込1",
        balanceAfter: 60_000,
      },
    ]);
    // The total never dips by the transfer, even within its day.
    expect(projection.total).toMatchObject({
      startBalance: 310_000,
      endBalance: 310_000,
      minBalance: 310_000,
      floorBreachDate: null,
      events: [],
    });
  });

  it("moves neither side of a standing transfer either bank's snapshot shows did not happen", () => {
    for (const [aDate, bDate] of [
      ["2026-12-26", "2026-11-30"],
      ["2026-11-30", "2026-12-26"],
    ] as const) {
      const projection = projectCashFlow({
        ...december(
          [bank("a", 300_000, { balanceDate: aDate }), bank("b", 10_000, { balanceDate: bDate })],
          { standingTransfers: [standing("a", "b", "2026-12-25", 50_000)] },
        ),
      });

      expect(projection.banks.flatMap(({ events }) => events)).toEqual([]);
    }
    // Both snapshots before its date: it lands on its date in both.
    const projection = projectCashFlow(
      december([bank("a", 300_000), bank("b", 10_000)], {
        standingTransfers: [standing("a", "b", "2026-12-25", 50_000)],
      }),
    );
    expect(
      projection.banks.flatMap(({ events }) =>
        events.map(({ date, amount }) => ({ date, amount })),
      ),
    ).toEqual([
      { date: "2026-12-25", amount: -50_000 },
      { date: "2026-12-25", amount: 50_000 },
    ]);
  });

  it("moves the one side of a standing transfer the other bank already lists, and the total with it", () => {
    // b holds December's already, and a's 11/30 balance still holds it.
    const stale = sides("source", { a: "2026-11-30", b: "2026-12-01" });
    expect(sideEvents(stale)).toEqual([[{ date: "2026-12-01", amount: -50_000 }], []]);
    expect(stale.total.endBalance).toBe(260_000);
    // A charge dated before a's snapshot is still owed.
    expect(sideEvents(sides("source", { a: "2026-12-03", b: "2026-12-03" }))).toEqual([
      [{ date: "2026-12-04", amount: -50_000 }],
      [],
    ]);
    // a's side left on 12/1, and b's 11/30 balance does not hold it yet.
    const arriving = sides("destination", { a: "2026-12-01", b: "2026-11-30" });
    expect(sideEvents(arriving)).toEqual([[], [{ date: "2026-12-01", amount: 50_000 }]]);
    expect(arriving.total.endBalance).toBe(360_000);
    // b synced on 12/1 without it, so it is not counted on to arrive.
    expect(sideEvents(sides("destination", { a: "2026-12-01", b: "2026-12-01" }))).toEqual([
      [],
      [],
    ]);
  });

  it("still charges a bill dated before the snapshot, and drops an inflow there", () => {
    const { banks } = projectCashFlow({
      ...december([bank("a", 100_000, { balanceDate: "2026-12-16" })], {
        periodicFlows: [periodic("a", "2026-12-15", -3_000), periodic("a", "2026-12-15", 2_000)],
      }),
      from: day("2026-12-16"),
    });

    expect(banks[0]?.events.map(({ date, amount }) => ({ date, amount }))).toEqual([
      { date: "2026-12-17", amount: -3_000 },
    ]);
    expect(banks[0]?.startBalance).toBe(100_000);
  });
});

const suggestionFor = (
  destination: string,
  deadline: string,
  shortfall: number,
  transfers: [string, number][],
  uncovered = 0,
) => ({
  destination: account(destination),
  deadline,
  shortfall,
  transfers: transfers.map(([source, amount]) => ({ source: account(source), amount })),
  uncovered,
});

describe("suggestTransfers", () => {
  it("moves the shortfall from a bank with spare money, the day before the balance drops", () => {
    const projection = projectCashFlow(
      december([bank("a", 488_600, { floor: 100_000 }), bank("b", 631_400, { floor: 100_000 })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400)],
      }),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-09", 51_800, [["b", 51_800]]),
    ]);
  });

  it("takes from the bank with the most spare money first", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 50_000, { floor: 100_000 }),
        bank("b", 160_000, { floor: 100_000 }),
        bank("c", 500_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-01", 50_000, [["c", 50_000]]),
    ]);
  });

  it("splits a shortfall across banks when no single bank can cover it", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 150_000, {
          floor: 100_000,
          manual: [{ id: 1, date: "2026-12-10", amount: -100_000 }],
        }),
        bank("b", 130_000, { floor: 100_000 }),
        bank("c", 130_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-09", 50_000, [
        ["b", 30_000],
        ["c", 20_000],
      ]),
    ]);
  });

  it("covers a later bank after the earlier one took from the bank with the most spare money", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 110_000, {
          floor: 100_000,
          manual: [{ id: 1, date: "2026-12-05", amount: -20_000 }],
        }),
        bank("b", 150_000, {
          floor: 100_000,
          manual: [{ id: 2, date: "2026-12-20", amount: -100_000 }],
        }),
        bank("x", 155_000, { floor: 100_000 }),
        bank("y", 112_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-04", 10_000, [["x", 10_000]]),
      suggestionFor("b", "2026-12-19", 50_000, [
        ["x", 45_000],
        ["y", 5_000],
      ]),
    ]);
  });

  it("covers both banks when the larger donor alone would cover only the first", () => {
    const projection = projectCashFlow(
      december([
        bank("big", 100_000),
        bank("small", 60_000),
        bank("early", 150_000, {
          floor: 100_000,
          manual: [{ id: 1, date: "2026-12-05", amount: -100_000 }],
        }),
        bank("late", 100_000, {
          floor: 100_000,
          manual: [{ id: 2, date: "2026-12-20", amount: -90_000 }],
        }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("early", "2026-12-04", 50_000, [["big", 50_000]]),
      suggestionFor("late", "2026-12-19", 90_000, [
        ["small", 60_000],
        ["big", 30_000],
      ]),
    ]);
  });

  it("sets the deadline before the first day below the floor, not the lowest day", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 120_000, {
          floor: 100_000,
          manual: [
            { id: 1, date: "2026-12-10", amount: -40_000 },
            { id: 2, date: "2026-12-20", amount: -30_000 },
          ],
        }),
        bank("b", 500_000),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-09", 50_000, [["b", 50_000]]),
    ]);
  });

  it("reports what the spare money cannot cover and keeps every donor at its floor", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 50_000, {
          floor: 100_000,
          manual: [{ id: 1, date: "2026-12-05", amount: -10_000 }],
        }),
        bank("b", 60_000, { floor: 100_000 }),
        bank("c", 170_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      suggestionFor("a", "2026-12-01", 60_000, [["c", 60_000]]),
      suggestionFor("b", "2026-12-01", 40_000, [["c", 10_000]], 30_000),
    ]);
  });

  it("covers the earliest deadline first, then the bank first by id, whatever their order", () => {
    const dropping = (externalId: string, date: string) =>
      bank(externalId, 100_000, { floor: 100_000, manual: [{ id: 1, date, amount: -30_000 }] });
    const donor = bank("donor", 130_000, { floor: 100_000 });

    expect(
      suggestTransfers(
        projectCashFlow(
          december([dropping("a", "2026-12-20"), dropping("b", "2026-12-10"), donor]),
        ),
      ),
    ).toEqual([
      suggestionFor("b", "2026-12-09", 30_000, [["donor", 30_000]]),
      suggestionFor("a", "2026-12-19", 30_000, [], 30_000),
    ]);
    expect(
      suggestTransfers(
        projectCashFlow(
          december([dropping("y", "2026-12-10"), dropping("x", "2026-12-10"), donor]),
        ),
      ),
    ).toEqual([
      suggestionFor("x", "2026-12-09", 30_000, [["donor", 30_000]]),
      suggestionFor("y", "2026-12-09", 30_000, [], 30_000),
    ]);
  });
});

function repayment(date: string, amount: number): LoanRepayment {
  return {
    accountExternalId: "a",
    description: "住宅ローン",
    categoryMinor: "住宅ローン",
    date: day(date),
    amount: yen(amount),
    lastPaymentDate: day("2026-11-27"),
    history: salaryHistory,
  };
}

describe("projectCashFlow at the edges of its range", () => {
  it("charges a card without a settlement bank to the total after the latest snapshot only", () => {
    // Both snapshots already hold what left before them.
    const projection = projectCashFlow(
      december(
        [
          bank("a", 100_000, { balanceDate: "2026-12-05" }),
          bank("b", 50_000, { balanceDate: "2026-12-02" }),
        ],
        {
          cardWithdrawals: [
            withdrawal("orphan", null, "2026-11-30", 1_000),
            withdrawal("orphan", null, "2026-12-01", 2_000),
            withdrawal("orphan", null, "2026-12-05", 3_000),
            withdrawal("orphan", null, "2026-12-06", 4_000),
          ],
        },
      ),
    );

    expect(
      projection.unmappedCards.flatMap(({ withdrawals }) => withdrawals.map(({ date }) => date)),
    ).toEqual(["2026-12-01", "2026-12-05", "2026-12-06"]);
    expect(projection.total).toMatchObject({
      effectiveFrom: "2026-12-05",
      startBalance: 150_000,
      endBalance: 146_000,
    });
    expect(
      projection.total.events.map(({ kind, date, accountExternalId, amount }) => ({
        kind,
        date,
        accountExternalId,
        amount,
      })),
    ).toEqual([
      { kind: "card_withdrawal", date: "2026-12-06", accountExternalId: null, amount: -4_000 },
    ]);
  });

  it("charges a card withdrawal from the day after the snapshot through the last day", () => {
    const { banks } = projectCashFlow(
      december([bank("a", 100_000)], {
        cardWithdrawals: [
          withdrawal("card", "a", "2026-11-30", 1_000),
          withdrawal("card", "a", "2026-12-01", 2_000),
          withdrawal("card", "a", "2026-12-31", 3_000),
          withdrawal("card", "a", "2027-01-01", 4_000),
        ],
      }),
    );

    expect(banks[0]?.events.map(({ date, amount }) => ({ date, amount }))).toEqual([
      { date: "2026-12-01", amount: -2_000 },
      { date: "2026-12-31", amount: -3_000 },
    ]);
  });

  it("projects the expected flows of known banks through the last day of the range", () => {
    const { banks } = projectCashFlow(
      december(
        [
          {
            ...bank("a", 100_000, {
              incomes: [
                { date: "2026-12-31", amount: 300_000 },
                { date: "2027-01-25", amount: 300_000 },
              ],
            }),
            loanRepayments: [repayment("2026-12-28", 80_000), repayment("2027-01-27", 80_000)],
          },
        ],
        {
          periodicFlows: [
            periodic("a", "2026-12-31", -1_000),
            periodic("a", "2027-01-05", -2_000),
            periodic("unknown", "2026-12-15", -4_000),
          ],
        },
      ),
    );

    expect(banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount }))).toEqual([
      { kind: "loan_repayment", date: "2026-12-28", amount: -80_000 },
      { kind: "periodic", date: "2026-12-31", amount: -1_000 },
      { kind: "income", date: "2026-12-31", amount: 300_000 },
    ]);
  });

  it("keeps a balance that only reaches its floor above it, and dates the low to its first day", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 100_000, {
          floor: 50_000,
          manual: [
            { id: 1, date: "2026-12-05", amount: -50_000 },
            { id: 2, date: "2026-12-10", amount: 10_000 },
            { id: 3, date: "2026-12-15", amount: -10_000 },
          ],
        }),
      ]),
    );

    expect(projection.banks[0]).toMatchObject({
      minBalance: 50_000,
      minDate: "2026-12-05",
      floorBreachDate: null,
    });
    expect(suggestTransfers(projection)).toEqual([]);
  });

  it("orders the flows of a day with equal amounts the same, whatever order they come in", () => {
    const flows = {
      recurring: [
        { id: 1, dayOfMonth: 5, amount: -1_000 },
        { id: 2, dayOfMonth: 5, amount: -1_000 },
      ],
      manual: [
        { id: 3, date: "2026-12-05", amount: -1_000 },
        { id: 4, date: "2026-12-05", amount: -1_000 },
      ],
    };
    const periodicFlows = [
      { ...periodic("a", "2026-12-05", -1_000), description: "電気代" },
      { ...periodic("a", "2026-12-05", -1_000), description: "ガス代" },
    ];
    const eventsOf = (order: <T>(list: T[]) => T[]) =>
      projectCashFlow(
        december(
          [bank("a", 100_000, { recurring: order(flows.recurring), manual: order(flows.manual) })],
          { periodicFlows: order(periodicFlows) },
        ),
      ).banks[0]?.events.map(({ kind, description }) => `${kind} ${description}`);

    expect(eventsOf((list) => list.toReversed())).toEqual(eventsOf((list) => list));
  });
});
