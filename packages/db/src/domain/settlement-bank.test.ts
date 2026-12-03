import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema } from "../types.ts";
import { settlementBanks } from "./settlement-bank.ts";

const payment = (cardExternalId: string, bankExternalId: string, date: string) => ({
  cardExternalId,
  bankExternalId,
  date: v.parse(isoDateSchema, date),
});

describe("settlementBanks", () => {
  it("derives a card's bank from its latest payment", () => {
    const banks = settlementBanks(
      [],
      [
        payment("card", "old-bank", "2026-10-27"),
        payment("card", "new-bank", "2026-11-27"),
        payment("card", "older-bank", "2026-09-27"),
      ],
    );

    expect(Object.fromEntries(banks)).toEqual({
      card: { externalId: "new-bank", source: "derived" },
    });
  });

  it("keeps the first listed of two payments on the same day", () => {
    const banks = settlementBanks(
      [],
      [payment("card", "first", "2026-11-27"), payment("card", "second", "2026-11-27")],
    );

    expect(banks.get("card")).toEqual({ externalId: "first", source: "derived" });
  });

  it("lets a configured bank win over a later payment", () => {
    const banks = settlementBanks(
      [{ cardExternalId: "card", bankExternalId: "configured-bank" }],
      [payment("card", "paying-bank", "2026-11-27")],
    );

    expect(banks.get("card")).toEqual({ externalId: "configured-bank", source: "configured" });
  });

  it("leaves a card with neither a setting nor a payment out", () => {
    expect(settlementBanks([], [payment("card", "bank", "2026-11-27")]).has("other")).toBe(false);
  });
});
