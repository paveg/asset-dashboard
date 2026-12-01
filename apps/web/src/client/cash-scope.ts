import type {
  CashEvent,
  CashFlowProjection,
  ScopeProjection,
  TransferSuggestion,
} from "@asset-dashboard/db/domain/cash-flow";
import type { AccountSummary } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { formatDay } from "./dates.ts";
import { formatYen } from "./money.ts";

// What GET /api/cash-forecast returns.
export type CashForecast = CashFlowProjection & { suggestions: TransferSuggestion[] };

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

export type ScopeView = {
  scope: CashScope;
  label: string;
  projection: ScopeProjection;
  suggestions: TransferSuggestion[];
};

// The view of one scope. A stored bank that the forecast no longer has
// falls back to the total. The total shows every suggestion, a bank only
// the ones that fill it.
export function viewOf(forecast: CashForecast, scope: CashScope): ScopeView {
  if (scope.kind === "bank") {
    const bank = forecast.banks.find((row) => row.account.externalId === scope.externalId);
    if (bank) {
      return {
        scope,
        label: bankLabel(bank.account),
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
    projection: forecast.total,
    suggestions: forecast.suggestions,
  };
}

export function bankLabel(account: AccountSummary): string {
  return account.institution;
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

// When the low comes: "今" when no event takes the balance below where it
// stands now.
export function lowDay(projection: ScopeProjection): string {
  return projection.minBalance === projection.startBalance ? "今" : formatDay(projection.minDate);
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
