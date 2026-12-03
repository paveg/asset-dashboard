// The single source for how amounts read on screen. A signed amount always
// carries "+" or "−" (U+2212), never the ASCII hyphen. Color carries
// meaning: vermilion marks a bad state, green a good outcome.

export type Tone = "ink" | "gain" | "loss" | "muted";

export const toneClass: Record<Tone, string> = {
  ink: "text-ink",
  gain: "text-gain",
  loss: "text-loss",
  muted: "text-muted",
};

// What a signed amount means, which decides its tone.
// - outcome: a result that is good when positive and bad when negative. A
//   month's net, a savings rate, an investment gain and its rate, a daily
//   change.
// - direction: which way money moves and nothing more. A scheduled event, a
//   change from last month, a transfer. The sign says it, so it stays ink.
export type Meaning = "outcome" | "direction";

export function toneOf(value: number, meaning: Meaning): Tone {
  if (meaning === "direction" || value === 0) return "ink";
  return value > 0 ? "gain" : "loss";
}

// A balance is bad only below its floor.
export function balanceTone(balance: number, floor: number): Tone {
  return balance < floor ? "loss" : "ink";
}

// The share of income kept, as a ratio: −0.3 when spending ran 30% over
// income. A month without income has none.
export function savingsRate(income: number, net: number): number | null {
  return income > 0 ? net / income : null;
}

const MINUS = "−";
const digits = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("ja-JP", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

// "always" writes "+" before a positive amount and "±" before zero, for
// changes. "negative" writes only the minus, for balances.
export type Sign = "always" | "negative";

export function formatYen(amount: number, sign: Sign = "negative"): string {
  return `${signOf(amount, sign)}¥${digits.format(Math.abs(amount))}`;
}

// rate is a ratio: 0.259 is 25.9%.
export function formatPercent(rate: number, sign: Sign = "negative", decimals: 0 | 1 = 1): string {
  const percent = Math.abs(rate * 100);
  const text = decimals === 0 ? digits.format(percent) : oneDecimal.format(percent);
  return `${signOf(rate, sign)}${text}%`;
}

function signOf(value: number, sign: Sign): string {
  if (value < 0) return MINUS;
  if (sign === "negative") return "";
  return value > 0 ? "+" : "±";
}
