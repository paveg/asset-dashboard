import type {
  CashFlowProjection,
  ScopeProjection,
  TransferSuggestion,
} from "@asset-dashboard/db/domain/cash-flow";
import type { AccountSummary } from "@asset-dashboard/db/types";
import * as v from "valibot";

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
