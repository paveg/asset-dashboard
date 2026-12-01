import type { ScrapeResult } from "@asset-dashboard/db/types";

export type Source = {
  name: string;
  fetch(): Promise<ScrapeResult>;
};
