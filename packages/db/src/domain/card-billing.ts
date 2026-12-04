import * as v from "valibot";
import {
  yenSchema,
  type AccountSummary,
  type BillingRule,
  type CardSettlementRow,
  type ExcludedCard,
  type IsoDate,
  type YearMonth,
  type Yen,
} from "../types.ts";
import { addDays, addMonths, dayInMonth, monthOf, nextWeekday } from "./calendar.ts";
import type { CardWithdrawal } from "./cash-flow.ts";

// The spending from start through end, both inclusive, is withdrawn on
// withdrawalDate. closingMonth is the month that holds end.
export type BillingPeriod = {
  closingMonth: YearMonth;
  start: IsoDate;
  end: IsoDate;
  withdrawalDate: IsoDate;
};

// A billing rule whose closing day may lie anywhere from
// earliestClosingDay through closingDay, as an inferred one can.
export type PeriodRule = BillingRule & { earliestClosingDay?: number | null };

// The periods of `rule` withdrawn in [from, to]. A withdrawal on a Saturday
// or Sunday moves to the Monday after, which can carry it into the next
// month, so the search starts a month before `from`. The first period
// follows a bill already paid, so it starts after the earliest closing day
// (widened).
export function billingPeriods(rule: PeriodRule, from: IsoDate, to: IsoDate): BillingPeriod[] {
  const periods: BillingPeriod[] = [];
  for (
    let month = addMonths(monthOf(from), -1);
    month <= monthOf(to);
    month = addMonths(month, 1)
  ) {
    const closingMonth = addMonths(month, -rule.withdrawalMonthOffset);
    const withdrawalDate = nextWeekday(dayInMonth(month, rule.withdrawalDay));
    if (withdrawalDate < from || to < withdrawalDate) continue;
    periods.push({
      closingMonth,
      start: addDays(dayInMonth(addMonths(closingMonth, -1), rule.closingDay), 1),
      end: dayInMonth(closingMonth, rule.closingDay),
      withdrawalDate,
    });
  }
  const [first, ...rest] = periods;
  return first ? [widened(first, rule), ...rest] : periods;
}

// `period` starting the day after the earliest closing day, for a period
// that follows a known bill: one paid, or one scraped. That bill closed on
// the card's true day, any day of the range, so this period holds every
// purchase the true one does. Every period ends on the latest day, so no
// purchase moves to a later bill than its own either, and the forecast never
// withdraws less by any date than the true rule would.
function widened(period: BillingPeriod, rule: PeriodRule): BillingPeriod {
  if (!rule.earliestClosingDay) return period;
  const closing = dayInMonth(addMonths(period.closingMonth, -1), rule.earliestClosingDay);
  return { ...period, start: addDays(closing, 1) };
}

// The category MoneyForward gives a card's withdrawal from a bank that it
// cannot link to the card as a transfer.
export const CARD_WITHDRAWAL_MINOR = "カード引き落とし";

export type CardBilling = {
  card: AccountSummary;
  settlementBankExternalId: string;
  rule: PeriodRule;
};

// A transaction of a card the card bills, so not a bank paying it.
// Spending is negative, a refund positive.
export type CardSpending = { cardExternalId: string; date: IsoDate; amount: Yen };

// A card with no billing rule whose bills keep a withdrawal day. Each
// month's bill is expected at `amount`, the largest of its latest `months`.
export type RecentBilling = {
  card: AccountSummary;
  settlementBankExternalId: string;
  withdrawalDay: number;
  amount: Yen;
  months: number;
};

// What the forecast takes from each card's settings: the periods of a
// configured or inferred rule, the recent bills of a card with none, or the
// card left out for its reason. A card unused lately is left out unlisted.
export function forecastBillings(rows: CardSettlementRow[]): {
  billings: CardBilling[];
  recent: RecentBilling[];
  excluded: ExcludedCard[];
} {
  const billings: CardBilling[] = [];
  const recent: RecentBilling[] = [];
  const excluded: ExcludedCard[] = [];
  for (const { card, bank, billing } of rows) {
    if (billing.source === "none") {
      if (billing.reason !== "unused") excluded.push({ card, reason: billing.reason });
      continue;
    }
    // A billing other than none needs a settlement bank.
    if (bank === null) continue;
    const settlementBankExternalId = bank.externalId;
    if (billing.source === "recent") {
      const { withdrawalDay, amount, months } = billing;
      recent.push({ card, settlementBankExternalId, withdrawalDay, amount, months });
    } else {
      const earliestClosingDay = billing.source === "inferred" ? billing.earliestClosingDay : null;
      billings.push({
        card,
        settlementBankExternalId,
        rule: { ...billing.rule, earliestClosingDay },
      });
    }
  }
  return { billings, recent, excluded };
}

// The scraped withdrawals plus an estimate for each period of a card with a
// billing rule that is withdrawn in [from, to], and the expected bill on
// each withdrawal day in [from, to] of a card with recent bills only. An
// estimate is the card's net spending over the period, and a period with no
// net spending has none. A scraped withdrawal of the same card in the same
// month replaces the estimate. A period that ends on or after today is
// still open.
export function withCardEstimates({
  from,
  to,
  today,
  scraped,
  billings,
  recent,
  spending,
}: {
  from: IsoDate;
  to: IsoDate;
  today: IsoDate;
  scraped: CardWithdrawal[];
  billings: CardBilling[];
  recent: RecentBilling[];
  spending: CardSpending[];
}): CardWithdrawal[] {
  const estimates = billings.flatMap(({ card, settlementBankExternalId, rule }) => {
    const periods = billingPeriods(rule, from, to);
    const kept = unscraped(card, periods, scraped);
    // A period after a scraped bill follows a known bill too.
    return kept
      .map((period) => {
        const before = periods[periods.indexOf(period) - 1];
        return before && !kept.includes(before) ? widened(period, rule) : period;
      })
      .flatMap((period): CardWithdrawal[] => {
        // A refund counts only from the day after the latest closing day
        // of the month before through the earliest one, the days sure to be
        // this bill's, so it lowers no bill it may not be in.
        const refundStart = addDays(
          dayInMonth(addMonths(period.closingMonth, -1), rule.closingDay),
          1,
        );
        const refundEnd = dayInMonth(
          period.closingMonth,
          rule.earliestClosingDay ?? rule.closingDay,
        );
        const net = spending
          .filter(
            (row) =>
              row.cardExternalId === card.externalId &&
              (row.amount < 0
                ? period.start <= row.date && row.date <= period.end
                : refundStart <= row.date && row.date <= refundEnd),
          )
          .reduce((sum, row) => sum + row.amount, 0);
        if (net >= 0) return [];
        return [
          {
            card,
            settlementBankExternalId,
            statementMonth: period.closingMonth,
            date: period.withdrawalDate,
            amount: v.parse(yenSchema, -net),
            basis: {
              kind: "estimated",
              periodStart: period.start,
              periodEnd: period.end,
              open: today <= period.end,
            },
          },
        ];
      });
  });
  // The periods of 末日締め翌月 give each withdrawal day and the month
  // before it as the statement month.
  const expected = recent.flatMap(
    ({ card, settlementBankExternalId, withdrawalDay, amount, months }) =>
      unscraped(
        card,
        billingPeriods({ closingDay: 31, withdrawalDay, withdrawalMonthOffset: 1 }, from, to),
        scraped,
      ).map((period): CardWithdrawal => ({
        card,
        settlementBankExternalId,
        statementMonth: period.closingMonth,
        date: period.withdrawalDate,
        amount,
        basis: { kind: "recent", months },
      })),
  );
  return [...scraped, ...estimates, ...expected];
}

// The periods of `card` no scraped withdrawal stands for. Each scraped
// withdrawal stands for one period: the one withdrawn in the same month, or
// the nearest of them when a weekend shift puts two in one month (10/31 is a
// Saturday, so it moves to 11/2, and 11/30 follows). A scraped date that is
// a weekend day still matches the period it shifted from.
function unscraped(
  card: AccountSummary,
  periods: BillingPeriod[],
  scraped: CardWithdrawal[],
): BillingPeriod[] {
  const replaced = new Set<IsoDate>();
  for (const row of scraped) {
    if (row.card.externalId !== card.externalId) continue;
    const byGap = periods
      .map((period) => ({ period, gap: daysBetween(row.date, period.withdrawalDate) }))
      .toSorted((a, b) => a.gap - b.gap);
    const match =
      byGap.find(({ period }) => monthOf(period.withdrawalDate) === monthOf(row.date)) ??
      byGap.find(({ gap }) => gap <= WEEKEND_SHIFT_DAYS);
    if (match) replaced.add(match.period.withdrawalDate);
  }
  return periods.filter((period) => !replaced.has(period.withdrawalDate));
}

// A weekend shift moves a withdrawal by at most two days.
const WEEKEND_SHIFT_DAYS = 2;

function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}
