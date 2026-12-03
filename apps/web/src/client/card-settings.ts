import type {
  CardSettlementInput,
  CardSettlementRow,
  WithdrawalMonthOffset,
} from "@asset-dashboard/db/types";

// One card's settings as the form holds them, each field empty until chosen.
export type Draft = {
  bankExternalId: string | null;
  closingDay: number | null;
  withdrawalDay: number | null;
  withdrawalMonthOffset: WithdrawalMonthOffset | null;
};

// What is saved. A derived bank is only a suggestion, so it is not saved.
export function savedOf({ bank, billing }: CardSettlementRow): Draft {
  return {
    bankExternalId: bank?.source === "configured" ? bank.externalId : null,
    closingDay: billing?.closingDay ?? null,
    withdrawalDay: billing?.withdrawalDay ?? null,
    withdrawalMonthOffset: billing?.withdrawalMonthOffset ?? null,
  };
}

// Where the form starts: what is saved, with a derived bank preselected.
export function draftOf(row: CardSettlementRow): Draft {
  return { ...savedOf(row), bankExternalId: row.bank?.externalId ?? null };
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
