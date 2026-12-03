import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../test/scrape-result.ts";
import { createDb } from "./index.ts";
import { saveScrapeResult } from "./repositories/save-scrape-result.ts";

const settle = (closingDay: number | null, withdrawalDay: number | null, offset: number | null) =>
  env.DB.prepare(
    `insert into card_settlement_accounts
       select card.id, bank.id, ?, ?, ? from accounts card, accounts bank
       where card.external_id = 'card' and bank.external_id = 'bank'`,
  )
    .bind(closingDay, withdrawalDay, offset)
    .run();

it.each([
  ["only partly set", 15, null, null],
  ["with a closing day past 31", 32, 10, 1],
  ["with a month offset of 3", 15, 10, 3],
])("refuses a billing rule %s", async (_, closingDay, withdrawalDay, offset) => {
  await saveScrapeResult(createDb(env.DB), scrapeResult({}));

  await expect(settle(closingDay, withdrawalDay, offset)).rejects.toThrow(/CHECK/);
});

it.each([
  ["no billing rule", null, null, null],
  ["a full billing rule", 31, 27, 2],
])("stores a settlement with %s", async (_, closingDay, withdrawalDay, offset) => {
  await saveScrapeResult(createDb(env.DB), scrapeResult({}));

  await expect(settle(closingDay, withdrawalDay, offset)).resolves.toBeDefined();
});
