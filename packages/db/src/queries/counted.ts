import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as v from "valibot";
import { transactions } from "../schema.ts";
import { COUNTED_ACCOUNT_TYPES, yenSchema } from "../types.ts";

// The stored 明細 MoneyForward still lists, as far as the runs read it.
export const listedTransaction = isNull(transactions.missingSince);

// What the totals, the balances and the forecast read of the stored 明細.
// MoneyForward leaves a 計算対象外 row out of its totals. Totals leave a
// transfer out either way, and the forecast still reads it as the link
// between two accounts, so an excluded transfer counts.
export const countedTransaction = and(
  listedTransaction,
  or(eq(transactions.excluded, false), eq(transactions.isTransfer, true)),
);

// A card's transaction the card bills: any but an inbound transfer, which
// is a bank paying the card. An outbound one, such as a fund 積立 charged to
// the card, is spending the card bills.
export const billedTransaction = and(
  countedTransaction,
  or(eq(transactions.isTransfer, false), lt(transactions.amount, v.parse(yenSchema, 0))),
);

export function isCountedAccountType(type: SQLiteColumn) {
  return inArray(type, COUNTED_ACCOUNT_TYPES);
}
