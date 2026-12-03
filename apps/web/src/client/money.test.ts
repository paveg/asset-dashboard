import { describe, expect, it } from "vitest";
import { balanceTone, formatPercent, formatYen, savingsRate, toneOf } from "./money.ts";

describe("formatYen", () => {
  it("groups thousands and shows no sign for a positive balance", () => {
    expect(formatYen(1_120_000)).toBe("¥1,120,000");
  });

  it("writes a negative amount with U+2212, not a hyphen", () => {
    expect(formatYen(-48_200)).toBe("−¥48,200");
  });

  it("writes zero without a sign", () => {
    expect(formatYen(0)).toBe("¥0");
  });

  it("puts + before a gain and − before a loss when the sign is always shown", () => {
    expect(formatYen(227_500, "always")).toBe("+¥227,500");
    expect(formatYen(-21_300, "always")).toBe("−¥21,300");
    expect(formatYen(0, "always")).toBe("±¥0");
  });
});

describe("formatPercent", () => {
  it("formats a ratio with one decimal by default", () => {
    expect(formatPercent(0.259)).toBe("25.9%");
  });

  it("signs a gain rate and a loss rate", () => {
    expect(formatPercent(0.259, "always")).toBe("+25.9%");
    expect(formatPercent(-0.031, "always")).toBe("−3.1%");
  });

  it("rounds to a whole percent when asked", () => {
    expect(formatPercent(0.6157, "negative", 0)).toBe("62%");
  });
});

describe("toneOf", () => {
  it("colors a positive outcome green, a negative one vermilion, and zero ink", () => {
    expect(toneOf(-60_000, "outcome")).toBe("loss");
    expect(toneOf(60_000, "outcome")).toBe("gain");
    expect(toneOf(0, "outcome")).toBe("ink");
  });

  it("keeps an amount that only shows direction ink, whichever its sign", () => {
    expect(toneOf(-180_000, "direction")).toBe("ink");
    expect(toneOf(250_000, "direction")).toBe("ink");
  });
});

describe("balanceTone", () => {
  it("colors a balance vermilion only below its floor", () => {
    expect(balanceTone(48_200, 100_000)).toBe("loss");
    expect(balanceTone(100_000, 100_000)).toBe("ink");
    expect(balanceTone(-1, 0)).toBe("loss");
  });
});

describe("savingsRate", () => {
  it("keeps the sign when spending runs over income", () => {
    const rate = savingsRate(200_000, -60_000);
    expect(rate).toBe(-0.3);
    expect(formatPercent(rate ?? 0, "negative", 0)).toBe("−30%");
    expect(toneOf(rate ?? 0, "outcome")).toBe("loss");
  });

  it("has no rate for a month without income", () => {
    expect(savingsRate(0, -50_000)).toBeNull();
  });
});
