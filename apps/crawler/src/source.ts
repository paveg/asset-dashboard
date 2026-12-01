import type { ScrapeResult } from "@money-daemon/db/types";

export type Source = {
  name: string;
  fetch(): Promise<ScrapeResult>;
};
