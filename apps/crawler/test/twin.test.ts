import { describe, expect, it } from "vitest";
import { buildScrapeResult } from "../src/moneyforward/build.ts";
import {
  renderCard,
  renderCashFlow,
  renderHistory,
  renderHome,
  renderLiability,
  renderPortfolio,
} from "./twin/pages.ts";
import { day1 } from "./twin/scenarios.ts";

describe("the twin's pages, read by the crawler's parsers", () => {
  const state = { group: "0", cashFlowMonth: "2026-12" };
  const cards = day1.accounts.filter((account) => account.category === "カード");
  const { result, skipped } = buildScrapeResult(
    {
      home: renderHome(day1, state),
      portfolio: renderPortfolio(day1, state),
      history: renderHistory(day1),
      liability: renderLiability(day1),
      cashFlowMonths: ["2026-12", "2026-11", "2026-10", "2026-09"].map((month) =>
        renderCashFlow(day1, state, month),
      ),
      cardDetails: cards.map((card) => ({ mfId: card.id, html: renderCard(day1, card) })),
    },
    "2026-12-03T00:00:00.000Z",
  );

  it("give back the scenario's accounts, skipping ポイント", () => {
    expect(result.accounts.map((account) => [account.externalId, account.type])).toEqual([
      ["mf-bank-1", "bank"],
      ["mf-card-a", "card"],
      ["mf-card-b", "card"],
      ["mf-sec-1", "securities"],
    ]);
    expect(skipped.accountsByCategory).toEqual({ ポイント: 1 });
  });

  it("give back each transaction but the excluded spending", () => {
    const byId = new Map(result.transactions.map((row) => [row.externalId, row]));
    expect(result.transactions).toHaveLength(day1.transactions.length - 2);
    expect(skipped.excludedTransactions).toBe(2);
    expect(byId.get("mf-paid-b-11")).toMatchObject({
      accountExternalId: "mf-card-b",
      amount: 40_000,
      isTransfer: true,
      counterpartAccountExternalId: "mf-bank-1",
    });
    expect(byId.get("mf-atm-12")).toMatchObject({
      amount: -10_000,
      isTransfer: true,
      counterpartAccountExternalId: null,
    });
    expect(byId.get("mf-loan-10")).toMatchObject({
      date: "2026-11-02",
      amount: -35_000,
      categoryMinor: "自動車ローン",
      isTransfer: false,
    });
  });

  it("give back the withdrawal of the billed card only", () => {
    expect(result.cardWithdrawals).toEqual([
      {
        cardAccountExternalId: "mf-card-b",
        statementMonth: "2026-11",
        date: "2026-12-28",
        amount: 25_000,
        confirmed: true,
      },
    ]);
  });
});
