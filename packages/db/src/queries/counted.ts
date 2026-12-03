import { eq, inArray, or } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { transactions } from "../schema.ts";
import { COUNTED_ACCOUNT_TYPES } from "../types.ts";

// What the totals, the balances and the forecast read of the stored 明細.
// MoneyForward leaves a 計算対象外 row out of its totals. Totals leave a
// transfer out either way, and the forecast still reads it as the link
// between two accounts, so an excluded transfer counts.
export const countedTransaction = or(
  eq(transactions.excluded, false),
  eq(transactions.isTransfer, true),
);

export function isCountedAccountType(type: SQLiteColumn) {
  return inArray(type, COUNTED_ACCOUNT_TYPES);
}
