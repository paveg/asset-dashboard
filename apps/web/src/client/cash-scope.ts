import type {
  CashEvent,
  CashFlowProjection,
  ScopeProjection,
  TransferSuggestion,
  WithdrawalBasis,
} from "@asset-dashboard/db/domain/cash-flow";
import type { PaidMonth } from "@asset-dashboard/db/domain/income";
import type { SeriesHistory } from "@asset-dashboard/db/domain/monthly-series";
import type { AccountSummary, ExcludedCard } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { formatDate, formatDay } from "./dates.ts";
import { formatYen } from "./money.ts";
import { transactionsHref } from "./transaction-view.ts";

// What GET /api/cash-forecast returns.
export type CashForecast = CashFlowProjection & {
  suggestions: TransferSuggestion[];
  excludedCards: ExcludedCard[];
};

export type CashScope = { kind: "total" } | { kind: "bank"; externalId: string };

export const TOTAL_SCOPE: CashScope = { kind: "total" };

const cashScopeSchema = v.variant("kind", [
  v.object({ kind: v.literal("total") }),
  v.object({ kind: v.literal("bank"), externalId: v.pipe(v.string(), v.minLength(1)) }),
]);

// localStorage is outside the app, so a stored scope is parsed, and anything
// unreadable falls back to the total.
export function parseStoredScope(raw: string | undefined): CashScope {
  if (raw === undefined) return TOTAL_SCOPE;
  try {
    const parsed = v.safeParse(cashScopeSchema, JSON.parse(raw));
    return parsed.success ? parsed.output : TOTAL_SCOPE;
  } catch {
    return TOTAL_SCOPE;
  }
}

export type BankLabels = (account: AccountSummary) => string;

export type ScopeView = {
  scope: CashScope;
  label: string;
  labelOf: BankLabels;
  projection: ScopeProjection;
  suggestions: TransferSuggestion[];
};

// The view of one scope. A stored bank that the forecast no longer has
// falls back to the total. The total shows every suggestion, a bank only
// the ones that fill it.
export function viewOf(forecast: CashForecast, scope: CashScope): ScopeView {
  const labelOf = bankLabels(forecast.banks.map((bank) => bank.account));
  if (scope.kind === "bank") {
    const bank = forecast.banks.find((row) => row.account.externalId === scope.externalId);
    if (bank) {
      return {
        scope,
        label: labelOf(bank.account),
        labelOf,
        projection: bank,
        suggestions: forecast.suggestions.filter(
          (suggestion) => suggestion.destination.externalId === scope.externalId,
        ),
      };
    }
  }
  return {
    scope: TOTAL_SCOPE,
    label: "合計",
    labelOf,
    projection: forecast.total,
    suggestions: forecast.suggestions,
  };
}

// A label per bank that tells it from the others: the institution alone,
// or "institution account name" where two banks share the institution.
// Banks that match on both are numbered.
export function bankLabels(accounts: AccountSummary[]): BankLabels {
  const named = (account: AccountSummary) =>
    accounts.filter((other) => other.institution === account.institution).length > 1
      ? `${account.institution} ${account.name}`
      : account.institution;
  const labels = new Map<string, string>();
  for (const account of accounts) {
    const label = named(account);
    const twins = accounts.filter((other) => named(other) === label);
    const ordinal = twins.length > 1 ? ` ${twins.indexOf(account) + 1}` : "";
    labels.set(account.externalId, `${label}${ordinal}`);
  }
  return (account) => labels.get(account.externalId) ?? account.institution;
}

// Tabs take string values.
export function scopeKey(scope: CashScope): string {
  return scope.kind === "total" ? "total" : `bank:${scope.externalId}`;
}

export function scopeFromKey(key: string): CashScope {
  return key.startsWith("bank:") ? { kind: "bank", externalId: key.slice(5) } : TOTAL_SCOPE;
}

// Where a scope stands against its floor. A breach names the event that
// first took the balance below the floor, which need not be the one that
// took it lowest.
export type FloorStatus =
  | { kind: "no-floor" }
  | { kind: "clear" }
  | { kind: "below-now" }
  | { kind: "breach"; event: CashEvent };

export function floorStatus(projection: ScopeProjection): FloorStatus {
  const { floor, floorBreachDate, startBalance, events } = projection;
  if (floor === 0) return { kind: "no-floor" };
  if (floorBreachDate === null) return { kind: "clear" };
  const event = startBalance < floor ? undefined : events.find((row) => row.balanceAfter < floor);
  return event ? { kind: "breach", event } : { kind: "below-now" };
}

// The tag on an event whose amount may still change: a card withdrawal not
// yet confirmed, or a loan repayment, income or periodic flow expected from
// the payments of its series.
export function eventTag(event: CashEvent): { label: string; tip: string } | null {
  switch (event.kind) {
    case "card_withdrawal":
      return withdrawalTag(event.basis);
    case "income":
      return {
        label: "見込み",
        tip: `${event.categoryMinor}。${event.dips ? dipPhrase(event.dips) : ""}${historyPhrase(event.history)}から推定`,
      };
    case "loan_repayment":
    case "periodic":
      return {
        label: "見込み",
        tip: `${event.categoryMinor}。${historyPhrase(event.history)}から推定`,
      };
    case "recurring":
    case "manual":
      return null;
  }
}

// "11月は例年少なめ（2025年 ¥130,000、2026年 ¥131,000）。".
function dipPhrase(dips: PaidMonth[]): string {
  const [first] = dips;
  if (!first) return "";
  const years = dips.map(({ month, amount }) => `${month.slice(0, 4)}年 ${formatYen(amount)}`);
  return `${Number(first.month.slice(5))}月は例年少なめ（${years.join("、")}）。`;
}

// The 明細 an expected amount comes from, and no other: the payments of the
// history its tag names, or the card's spending in a billing period, as the
// estimate sums it, transfers left out. An event with nothing behind it has
// none.
export function eventHref(event: CashEvent): ReturnType<typeof transactionsHref> | null {
  switch (event.kind) {
    case "loan_repayment":
    case "income":
    case "periodic":
      return transactionsHref(
        { kind: "range", from: event.history.first, to: event.history.last },
        { account: event.accountExternalId, ids: event.history.payments },
      );
    case "card_withdrawal":
      return event.basis.kind === "estimated"
        ? transactionsHref(
            { kind: "range", from: event.basis.periodStart, to: event.basis.periodEnd },
            { account: event.card.externalId, billed: true },
          )
        : null;
    case "recurring":
    case "manual":
      return null;
  }
}

// "3か月分（9/15〜11/16、¥2,233〜¥3,300）".
function historyPhrase({ months, first, last, least, most }: SeriesHistory): string {
  const amounts = least === most ? formatYen(least) : `${formatYen(least)}〜${formatYen(most)}`;
  return `${months}か月分（${formatDay(first)}〜${formatDay(last)}、${amounts}）`;
}

// Whether an event takes money out of the deposits: a card withdrawal, a
// loan repayment, or a periodic outflow other than a transfer to another
// bank.
export function isWithdrawal(event: CashEvent): boolean {
  switch (event.kind) {
    case "card_withdrawal":
    case "loan_repayment":
      return true;
    case "periodic":
      return event.amount < 0 && event.transferAccountExternalId === null;
    case "income":
    case "recurring":
    case "manual":
      return false;
  }
}

// The tag on a card withdrawal whose amount may still change. A confirmed
// statement has none.
export function withdrawalTag(basis: WithdrawalBasis): { label: string; tip: string } | null {
  switch (basis.kind) {
    case "confirmed":
      return null;
    case "unconfirmed":
      return { label: "未確定", tip: "請求額の確定前" };
    case "estimated": {
      const period = `${formatDay(basis.periodStart)}〜${formatDay(basis.periodEnd)}の利用`;
      return basis.open
        ? { label: "利用中", tip: `${period}。締め日まで増えます` }
        : { label: "見込み", tip: `${period}から計算` };
    }
    case "recent":
      return {
        label: "見込み",
        tip: `締め日が分からないため、直近${basis.months}か月で最も多い引き落とし額`,
      };
  }
}

// When the low comes: "今" when no event takes the balance below where it
// stands now.
export function lowDay(projection: ScopeProjection): string {
  return projection.minBalance === projection.startBalance ? "今" : formatDay(projection.minDate);
}

// What the headline says goes wrong: the scope's own fall below its floor,
// or in the total, each bank that falls below its own. Empty when none does.
export function shortfalls(forecast: CashForecast, view: ScopeView): string[] {
  const own = floorStatus(view.projection).kind;
  if (own === "breach" || own === "below-now") return [floorSentence(view.projection)];
  if (view.scope.kind !== "total") return [];
  return forecast.banks.flatMap((bank) => {
    const status = floorStatus(bank);
    const name = view.labelOf(bank.account);
    const floor = formatYen(bank.floor);
    switch (status.kind) {
      case "below-now":
        return [`${name}は今、安全ライン ${floor} を下回っています`];
      case "breach":
        return [`${name}は${formatDay(status.event.date)}に安全ライン ${floor} を下回ります`];
      case "no-floor":
      case "clear":
        return [];
    }
  });
}

// One sentence on the floor, shared by the ⓘ under 最低残高 and the chart's
// label so the two never disagree.
export function floorSentence(projection: ScopeProjection): string {
  const status = floorStatus(projection);
  const floor = formatYen(projection.floor);
  switch (status.kind) {
    case "no-floor":
      return "期間中でいちばん低い残高です";
    case "clear":
      return lowDay(projection) === "今"
        ? `今の残高がこの期間の最低です。安全ライン ${floor} を下回りません`
        : `安全ライン ${floor} を下回りません`;
    case "below-now":
      return `今の残高が安全ライン ${floor} を下回っています`;
    case "breach":
      return `${formatDay(status.event.date)}の${status.event.description}の後、安全ライン ${floor} を下回ります`;
  }
}

// Two events can share every field, as two equal payments of one series on
// one day, so a repeated key takes a count.
export function eventKeys(events: CashEvent[]): [string, CashEvent][] {
  const seen = new Map<string, number>();
  return events.map((event) => {
    const key = eventKey(event);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return [count === 0 ? key : `${key}-${count}`, event];
  });
}

function eventKey(event: CashEvent): string {
  switch (event.kind) {
    case "card_withdrawal":
      return `card-${event.card.externalId}-${event.statementMonth}-${event.date}`;
    case "recurring":
      return `recurring-${event.recurringFlowId}-${event.date}`;
    case "manual":
      return `manual-${event.manualFlowId}`;
    case "loan_repayment":
      return `loan-${event.accountExternalId}-${event.categoryMinor}-${event.description}-${event.date}`;
    case "income":
      return `income-${event.accountExternalId}-${event.categoryMinor}-${event.description}-${event.date}-${event.amount}`;
    case "periodic":
      return `periodic-${event.accountExternalId}-${event.categoryMinor}-${event.description}-${event.date}-${event.amount}`;
  }
}

export function reserveSummary({ minBalance, minDate, floor }: ScopeProjection): string {
  const difference = minBalance - floor;
  const margin =
    difference < 0 ? `不足額 ${formatYen(-difference)}` : `余裕額 ${formatYen(difference)}`;
  return `全口座合計の最低残高日 ${formatDate(minDate)}\n${margin}（最低確保残高 ${formatYen(floor)}）`;
}
