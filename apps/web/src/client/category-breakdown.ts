import type { MonthlySummary } from "@asset-dashboard/db/types";

// One row of a breakdown. key tells apart two categories that read alike,
// such as the major その他 and 収入's minor その他.
export type CategoryRow = {
  key: string;
  name: string;
  amount: number;
  categoryMajor: string;
  categoryMinor: string | null;
};

// The categories that brought money in, or took it out, largest first. Each
// category nets to one side, so the income rows less the expense rows come
// to the month's net.
export function breakdown(summary: MonthlySummary, side: "income" | "expense"): CategoryRow[] {
  const sign = side === "income" ? 1 : -1;
  const rows = summary.byCategory.filter((row) => row.amount * sign > 0);
  const names = rows.map((row) => row.categoryMinor ?? row.categoryMajor);
  return rows
    .map((row, index) => {
      const name = names[index] ?? row.categoryMajor;
      const shared = names.indexOf(name) !== names.lastIndexOf(name);
      return {
        key: JSON.stringify([row.categoryMajor, row.categoryMinor]),
        name: shared && row.categoryMinor !== null ? `${name}（${row.categoryMajor}）` : name,
        amount: row.amount * sign,
        categoryMajor: row.categoryMajor,
        categoryMinor: row.categoryMinor,
      };
    })
    .toSorted((a, b) => b.amount - a.amount);
}
