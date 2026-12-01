import type { YearMonth } from "@asset-dashboard/db/types";
import { useLocalStorage } from "@mantine/hooks";
import { currentMonth, parseStoredMonth, shiftMonth } from "./dates.ts";

// The month the 収支 screen shows. It starts at last month, the latest one
// whose books are closed, and the home screen's month card sets it before
// it links there.
export function useReportMonth() {
  return useLocalStorage<YearMonth>({
    key: "asset-dashboard:month",
    defaultValue: shiftMonth(currentMonth(), -1),
    getInitialValueInEffect: false,
    serialize: (value) => value,
    deserialize: parseStoredMonth,
  });
}
