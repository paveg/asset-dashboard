import type { YearMonth } from "../types.ts";

// MoneyForward's /cf from the 1st of the month, in the query shape of /cf's
// own CSV link. Not yet opened on the live site.
export function moneyforwardMonthUrl(month: YearMonth): string {
  const [year = "", monthNumber = ""] = month.split("-");
  return `https://moneyforward.com/cf?from=${year}/${monthNumber}/01&month=${Number(monthNumber)}&year=${year}`;
}
