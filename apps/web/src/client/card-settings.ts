import type {
  BillingSource,
  CardSettlementInput,
  CardSettlementRow,
  ExcludedCard,
  WithdrawalMonthOffset,
} from "@asset-dashboard/db/types";
import { formatYen } from "./money.ts";

// One card's settings as the form holds them, each field empty until chosen.
export type Draft = {
  bankExternalId: string | null;
  closingDay: number | null;
  withdrawalDay: number | null;
  withdrawalMonthOffset: WithdrawalMonthOffset | null;
};

// What is saved. A derived bank and an inferred rule are only suggestions,
// so they are not saved.
export function savedOf({ bank, billing }: CardSettlementRow): Draft {
  const rule = billing.source === "configured" ? billing.rule : null;
  return {
    bankExternalId: bank?.source === "configured" ? bank.externalId : null,
    closingDay: rule?.closingDay ?? null,
    withdrawalDay: rule?.withdrawalDay ?? null,
    withdrawalMonthOffset: rule?.withdrawalMonthOffset ?? null,
  };
}

// Where the form starts: what is saved, with a derived bank and an inferred
// rule preselected.
export function draftOf(row: CardSettlementRow): Draft {
  return {
    ...savedOf(row),
    bankExternalId: row.bank?.externalId ?? null,
    ...(row.billing.source === "inferred" ? row.billing.rule : {}),
  };
}

// The PUT body for a draft, or null while it cannot be saved: no bank yet,
// or a billing rule only partly chosen. A draft with no rule field chosen
// saves the bank alone.
export function bodyOf(draft: Draft): CardSettlementInput | null {
  const { bankExternalId, closingDay, withdrawalDay, withdrawalMonthOffset } = draft;
  if (bankExternalId === null) return null;
  if (closingDay !== null && withdrawalDay !== null && withdrawalMonthOffset !== null) {
    return { bankExternalId, billing: { closingDay, withdrawalDay, withdrawalMonthOffset } };
  }
  if (closingDay === null && withdrawalDay === null && withdrawalMonthOffset === null) {
    return { bankExternalId, billing: null };
  }
  return null;
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.bankExternalId === b.bankExternalId &&
    a.closingDay === b.closingDay &&
    a.withdrawalDay === b.withdrawalDay &&
    a.withdrawalMonthOffset === b.withdrawalMonthOffset
  );
}

// 31 stands for the last day of every month.
export function dayLabel(day: number): string {
  return day === 31 ? "末日" : `${day}日`;
}

export const OFFSET_LABELS: Record<WithdrawalMonthOffset, string> = { 1: "翌月", 2: "翌々月" };

type BillingGap = Extract<BillingSource, { source: "recent" | "none" }>["reason"];

// Why a card has no billing rule.
const GAP_LABELS: Record<BillingGap, string> = {
  unused: "先月から利用がありません",
  "no-settlement-bank": "引き落とし口座が分かりません",
  "few-withdrawals": "引き落としの履歴が3か月分ありません",
  "irregular-day": "引き落とし日が毎月そろっていません",
  mismatch: "利用額と引き落とし額が合いません",
  ambiguous: "締め日の候補を1つに絞れません",
};

// How the forecast takes a card's withdrawals, in a line under its row. A
// rule saved since the row loaded is configured.
export function billingNote(billing: BillingSource, saved: Draft): string {
  const configured = "設定した締め日と引き落とし日で見込みます";
  if (bodyOf(saved)?.billing) return configured;
  switch (billing.source) {
    case "configured":
      return configured;
    case "inferred":
      if (billing.earliestClosingDay !== null) {
        const [earliest, latest] = [billing.earliestClosingDay, billing.rule.closingDay].map(
          dayLabel,
        );
        return `締め日は${earliest}〜${latest}のどこか。多めに見て${latest}締めで見積もり、次の引き落としには${earliest}締めの翌日からの利用を数えます`;
      }
      return `締め日と引き落とし日は、${billing.checkedMonths}か月中${billing.matchedMonths}か月の引き落とし額と一致します`;
    case "recent":
      return `${GAP_LABELS[billing.reason]}。毎月${dayLabel(billing.withdrawalDay)}に、直近${billing.months}か月で最も多い${formatYen(billing.amount)}を見込みます`;
    case "none":
      return `${GAP_LABELS[billing.reason]}。利用分は見込みに入れていません`;
  }
}

// "カード（引き落とし口座が分かりません）".
export function excludedLabel({ card, reason }: ExcludedCard): string {
  return `${card.name}（${GAP_LABELS[reason]}）`;
}
