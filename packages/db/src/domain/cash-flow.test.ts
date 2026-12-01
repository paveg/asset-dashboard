import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema } from "../types.ts";
import {
  projectCashFlow,
  suggestTransfers,
  type BankInput,
  type CardWithdrawal,
  type CashFlowInput,
} from "./cash-flow.ts";

const yen = (amount: number) => v.parse(yenSchema, amount);
const day = (date: string) => v.parse(isoDateSchema, date);
const month = (value: string) => v.parse(yearMonthSchema, value);
const account = (externalId: string) => ({ externalId, name: externalId, institution: "Test" });

function bank(
  externalId: string,
  balance: number,
  {
    floor = 0,
    recurring = [],
    manual = [],
  }: {
    floor?: number;
    recurring?: { id: number; dayOfMonth: number; amount: number; active?: boolean }[];
    manual?: { id: number; date: string; amount: number }[];
  } = {},
): BankInput {
  return {
    account: account(externalId),
    balance: yen(balance),
    balanceDate: day("2026-11-30"),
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
  };
}

function withdrawal(
  card: string,
  settlementBankExternalId: string | null,
  date: string,
  amount: number,
  confirmed = true,
): CardWithdrawal {
  return {
    card: account(card),
    settlementBankExternalId,
    statementMonth: month(date.slice(0, 7)),
    date: day(date),
    amount: yen(amount),
    confirmed,
  };
}

function december(
  banks: BankInput[],
  { cardWithdrawals = [], totalFloor = 0 }: { cardWithdrawals?: CardWithdrawal[]; totalFloor?: number } = {},
): CashFlowInput {
  return {
    from: day("2026-12-01"),
    to: day("2026-12-31"),
    totalFloor: yen(totalFloor),
    banks,
    cardWithdrawals,
  };
}

describe("projectCashFlow", () => {
  it("walks a bank's balance through its card withdrawal and salary", () => {
    const projection = projectCashFlow(
      december(
        [bank("a", 488_600, { floor: 100_000, recurring: [{ id: 1, dayOfMonth: 25, amount: 320_000 }] })],
        { cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400, false)] },
      ),
    );

    expect(projection.banks).toEqual([
      {
        account: account("a"),
        balanceDate: "2026-11-30",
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
            confirmed: false,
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
      ...december([bank("a", 0, { recurring: [{ id: 1, dayOfMonth: 31, amount: 1_000 }] })]),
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

  it("lists a card without a settlement bank as unmapped and leaves it out of every balance", () => {
    const projection = projectCashFlow(
      december([bank("a", 100_000)], {
        cardWithdrawals: [
          withdrawal("orphan", null, "2026-12-27", 30_000, false),
          withdrawal("orphan", null, "2026-12-10", 20_000),
          withdrawal("orphan", null, "2027-01-10", 10_000),
        ],
      }),
    );

    expect(projection.unmappedCards).toEqual([
      {
        card: account("orphan"),
        withdrawals: [
          { statementMonth: "2026-12", date: "2026-12-10", amount: 20_000, confirmed: true },
          { statementMonth: "2026-12", date: "2026-12-27", amount: 30_000, confirmed: false },
        ],
      },
    ]);
    expect(projection.banks[0]?.events).toEqual([]);
    expect(projection.total.events).toEqual([]);
  });

  it("projects the total of all banks against the total floor", () => {
    const { total, banks } = projectCashFlow(
      december(
        [
          bank("a", 200_000, { floor: 50_000, manual: [{ id: 1, date: "2026-12-20", amount: -100_000 }] }),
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
    expect(total.events.map(({ accountExternalId, balanceAfter }) => ({ accountExternalId, balanceAfter }))).toEqual([
      { accountExternalId: "b", balanceAfter: 290_000 },
      { accountExternalId: "a", balanceAfter: 190_000 },
    ]);
    expect(banks.map(({ floor, floorBreachDate }) => ({ floor, floorBreachDate }))).toEqual([
      { floor: 50_000, floorBreachDate: null },
      { floor: 200_000, floorBreachDate: "2026-12-01" },
    ]);
  });
});

describe("suggestTransfers", () => {
  it("moves the shortfall from a bank with enough surplus, the day before the balance drops", () => {
    const projection = projectCashFlow(
      december([bank("a", 488_600, { floor: 100_000 }), bank("b", 631_400, { floor: 100_000 })], {
        cardWithdrawals: [withdrawal("card", "a", "2026-12-10", 440_400)],
      }),
    );

    expect(suggestTransfers(projection)).toEqual([
      { source: account("b"), destination: account("a"), amount: 51_800, deadline: "2026-12-09" },
    ]);
  });

  it("prefers the donor with the largest surplus", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 50_000, { floor: 100_000 }),
        bank("b", 160_000, { floor: 100_000 }),
        bank("c", 500_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      { source: account("c"), destination: account("a"), amount: 50_000, deadline: "2026-12-01" },
    ]);
  });

  it("suggests nothing when no single bank covers the shortfall", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 50_000, { floor: 100_000 }),
        bank("b", 130_000, { floor: 100_000 }),
        bank("c", 130_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([]);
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
      { source: account("b"), destination: account("a"), amount: 50_000, deadline: "2026-12-09" },
    ]);
  });

  it("does not spend one donor's surplus twice", () => {
    const projection = projectCashFlow(
      december([
        bank("a", 50_000, { floor: 100_000, manual: [{ id: 1, date: "2026-12-05", amount: -10_000 }] }),
        bank("b", 60_000, { floor: 100_000 }),
        bank("c", 170_000, { floor: 100_000 }),
      ]),
    );

    expect(suggestTransfers(projection)).toEqual([
      { source: account("c"), destination: account("a"), amount: 60_000, deadline: "2026-12-01" },
    ]);
  });
});
