import type { YearMonth } from "@asset-dashboard/db/types";
import { useLocalStorage } from "@mantine/hooks";
import { useEffect } from "react";
import { defaultMonth, parseMonth, parseStoredMonth } from "./dates.ts";
import { navigate, replace, useQueryParam, type Href } from "./router.ts";

export function monthlyHref(month: YearMonth): Href {
  return `/monthly?month=${month}`;
}

// The month the 収支 screen shows. The URL carries it, so back and forward
// restore it. A URL without one opens the month shown last, or last month,
// the latest one whose books are closed, and is rewritten to carry it.
export function useReportMonth(): [YearMonth, (month: YearMonth) => void] {
  const [stored, setStored] = useLocalStorage<YearMonth>({
    key: "asset-dashboard:month",
    defaultValue: defaultMonth(),
    getInitialValueInEffect: false,
    serialize: (value) => value,
    deserialize: parseStoredMonth,
  });
  const fromUrl = parseMonth(useQueryParam("month"));
  const month = fromUrl ?? stored;

  useEffect(() => {
    if (fromUrl === null) replace(monthlyHref(month));
    setStored(month);
  }, [fromUrl, month, setStored]);

  return [month, (next) => navigate(monthlyHref(next))];
}
