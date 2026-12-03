import type { IsoDate, SettlementBank } from "../types.ts";

export type ConfiguredSettlement = { cardExternalId: string; bankExternalId: string };

// A bank's outflow whose transfer counterpart is a card.
export type CardPayment = { cardExternalId: string; bankExternalId: string; date: IsoDate };

// Each card's settlement bank. A configured bank always wins. A card without
// one takes the bank of its latest payment, and of payments on the same day,
// the first listed.
export function settlementBanks(
  configured: ConfiguredSettlement[],
  payments: CardPayment[],
): Map<string, SettlementBank> {
  const latest = new Map<string, CardPayment>();
  for (const payment of payments) {
    const current = latest.get(payment.cardExternalId);
    if (!current || current.date < payment.date) latest.set(payment.cardExternalId, payment);
  }
  const banks = new Map<string, SettlementBank>(
    [...latest.values()].map(({ cardExternalId, bankExternalId }) => [
      cardExternalId,
      { externalId: bankExternalId, source: "derived" },
    ]),
  );
  for (const { cardExternalId, bankExternalId } of configured) {
    banks.set(cardExternalId, { externalId: bankExternalId, source: "configured" });
  }
  return banks;
}
