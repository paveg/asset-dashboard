import { addDays } from "@asset-dashboard/db/domain/calendar";
import {
  projectCashFlow,
  type CashEvent,
  type ManualFlow,
  type ScopeProjection,
} from "@asset-dashboard/db/domain/cash-flow";
import { isoDateSchema, yenSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { cashDays, dayAt, restingMarks } from "./cash-chart.ts";

const date = (value: string) => v.parse(isoDateSchema, value);
const yen = (value: number) => v.parse(yenSchema, value);

function flow(id: number, day: string, amount: number, balanceAfter: number): CashEvent {
  return {
    kind: "manual",
    manualFlowId: id,
    accountExternalId: "a",
    date: date(day),
    amount: yen(amount),
    description: `flow ${id}`,
    balanceAfter: yen(balanceAfter),
  };
}

function projection(startBalance: number, events: CashEvent[], floor = 0): ScopeProjection {
  return {
    effectiveFrom: date("2026-12-10"),
    startBalance: yen(startBalance),
    endBalance: yen(events.at(-1)?.balanceAfter ?? startBalance),
    minBalance: yen(Math.min(startBalance, ...events.map((e) => e.balanceAfter))),
    minDate: date("2026-12-10"),
    floor: yen(floor),
    floorBreachDate: null,
    events,
  };
}

describe("cashDays", () => {
  it("lists every day through the end with the balance at its close", () => {
    const days = cashDays(
      projection(100_000, [flow(1, "2026-12-11", -30_000, 70_000)]),
      date("2026-12-13"),
    );
    expect(days.map((day) => [day.date, day.low, day.balance, day.flows.length])).toEqual([
      ["2026-12-10", 100_000, 100_000, 0],
      ["2026-12-11", 70_000, 70_000, 1],
      ["2026-12-12", 70_000, 70_000, 0],
      ["2026-12-13", 70_000, 70_000, 0],
    ]);
  });

  it("keeps every flow of one day on it, the day closing on the last", () => {
    const first = flow(1, "2026-12-11", -30_000, 70_000);
    const second = flow(2, "2026-12-11", 50_000, 120_000);
    const [, day] = cashDays(projection(100_000, [first, second]), date("2026-12-12"));
    expect(day?.flows).toEqual([first, second]);
    expect(day?.balance).toBe(120_000);
  });

  it("keeps the dip of a day that pays out before money comes in", () => {
    const days = cashDays(
      projection(100_000, [
        flow(1, "2026-12-11", -80_000, 20_000),
        flow(2, "2026-12-11", 300_000, 320_000),
      ]),
      date("2026-12-12"),
    );
    expect(days.map((day) => [day.low, day.balance])).toEqual([
      [100_000, 100_000],
      [20_000, 320_000],
      [320_000, 320_000],
    ]);
  });

  it("counts the opening balance in the first day's low", () => {
    const [first] = cashDays(
      projection(100_000, [flow(1, "2026-12-10", 50_000, 150_000)]),
      date("2026-12-11"),
    );
    expect([first?.low, first?.balance]).toEqual([100_000, 150_000]);
  });

  it("puts a flow dated before the first day on it and leaves out one after the end", () => {
    const days = cashDays(
      projection(100_000, [
        flow(1, "2026-12-09", -10_000, 90_000),
        flow(2, "2026-12-20", -10_000, 80_000),
      ]),
      date("2026-12-11"),
    );
    expect(days.map((day) => day.balance)).toEqual([90_000, 90_000]);
    expect(days.flatMap((day) => day.flows).map((f) => f.description)).toEqual(["flow 1"]);
  });

  it("has the first day alone when the end comes before it", () => {
    expect(cashDays(projection(5, []), date("2026-12-01"))).toHaveLength(1);
  });
});

describe("restingMarks", () => {
  const days = cashDays(
    projection(
      300_000,
      [
        flow(1, "2026-12-11", -150_000, 150_000),
        flow(2, "2026-12-12", -100_000, 50_000),
        flow(3, "2026-12-13", 200_000, 250_000),
        flow(4, "2026-12-14", -200_000, 50_000),
      ],
      100_000,
    ),
    date("2026-12-15"),
  );

  it("points to the first day of the lowest balance", () => {
    expect(restingMarks(days, 100_000).low).toBe(2);
  });

  it("finds the first day below the floor", () => {
    expect(restingMarks(days, 200_000).breach).toBe(1);
    expect(restingMarks(days, 100_000).breach).toBe(2);
  });

  it("has no breach without a floor or above it", () => {
    expect(restingMarks(days, 0).breach).toBeNull();
    expect(restingMarks(days, 50_000).breach).toBeNull();
  });

  it("rests on the day of a dip the day's close hides", () => {
    const dip = cashDays(
      projection(300_000, [
        flow(1, "2026-12-11", -100_000, 200_000),
        flow(2, "2026-12-12", -250_000, -50_000),
        flow(3, "2026-12-12", 300_000, 250_000),
      ]),
      date("2026-12-13"),
    );
    expect(restingMarks(dip, 100_000)).toEqual({ low: 2, breach: 2 });
  });

  it("rests on today when nothing goes lower", () => {
    const flat = cashDays(projection(100_000, []), date("2026-12-12"));
    expect(restingMarks(flat, 0)).toEqual({ low: 0, breach: null });
  });
});

// A projection from the domain with flows drawn from a seeded generator:
// several banks, several flows a day of either sign, some days before the
// window.
function randomForecast(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const from = date("2026-12-10");
  const to = addDays(from, int(0, 40));
  let id = 0;
  const banks = Array.from({ length: int(1, 3) }, (_, bank) => {
    const flows: ManualFlow[] = Array.from({ length: int(0, 25) }, () => ({
      id: ++id,
      date: addDays(from, int(-3, 45)),
      amount: yen(int(-40, 40) * 5_000),
      description: `flow ${id}`,
    }));
    return {
      account: { externalId: `bank-${bank}`, name: "普通", institution: `${bank}銀行` },
      balance: yen(int(0, 60) * 5_000),
      balanceDate: next() < 0.3 ? null : addDays(from, int(-3, 3)),
      floor: yen(next() < 0.3 ? 0 : int(1, 30) * 5_000),
      recurringFlows: [],
      manualFlows: flows,
      loanRepayments: [],
      incomes: [],
    };
  });
  return projectCashFlow({
    from,
    to,
    totalFloor: yen(next() < 0.3 ? 0 : int(1, 60) * 5_000),
    banks,
    cardWithdrawals: [],
    periodicFlows: [],
    standingTransfers: [],
  });
}

describe("restingMarks against the projection", () => {
  it("rests on the headline's low and marks its floor breach, on any forecast", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const forecast = randomForecast(seed);
      for (const scope of [forecast.total, ...forecast.banks]) {
        const days = cashDays(scope, forecast.to);
        const marks = restingMarks(days, scope.floor);
        const low = days[marks.low];
        expect({ seed, low: low?.low, date: low?.date }).toEqual({
          seed,
          low: scope.minBalance,
          date: scope.minDate,
        });
        expect({
          seed,
          breach: marks.breach === null ? null : (days[marks.breach]?.date ?? "missing"),
        }).toEqual({ seed, breach: scope.floor === 0 ? null : scope.floorBreachDate });
      }
    }
  });
});

describe("dayAt", () => {
  it("gives the day whose slot holds the pointer", () => {
    expect(dayAt(0, 100, 4)).toBe(0);
    expect(dayAt(24.9, 100, 4)).toBe(0);
    expect(dayAt(25, 100, 4)).toBe(1);
    expect(dayAt(99, 100, 4)).toBe(3);
  });

  it("clamps a pointer outside the plot to the first or last day", () => {
    expect(dayAt(-20, 100, 4)).toBe(0);
    expect(dayAt(140, 100, 4)).toBe(3);
  });

  it("is the first day for a single day or a plot not laid out yet", () => {
    expect(dayAt(50, 100, 1)).toBe(0);
    expect(dayAt(50, 0, 4)).toBe(0);
  });
});
