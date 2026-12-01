// The single source for how amounts read on screen. A gain is ink and a loss
// is vermilion. A signed amount always carries "+" or "−" (U+2212), never
// the ASCII hyphen.

export type Tone = "gain" | "loss" | "neutral";

export const toneClass: Record<Tone, string> = {
  gain: "text-gain",
  loss: "text-loss",
  neutral: "text-muted",
};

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

export function toneOf(amount: number): Tone {
  if (amount > 0) return "gain";
  if (amount < 0) return "loss";
  return "neutral";
}

function signOf(value: number, sign: Sign): string {
  if (value < 0) return MINUS;
  if (sign === "negative") return "";
  return value > 0 ? "+" : "±";
}
