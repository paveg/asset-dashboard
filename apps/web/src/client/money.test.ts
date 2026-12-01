import { describe, expect, it } from "vitest";
import { formatPercent, formatYen, toneOf } from "./money.ts";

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
  it("maps a positive amount to gain, a negative one to loss, and zero to neutral", () => {
    expect(toneOf(1)).toBe("gain");
    expect(toneOf(-1)).toBe("loss");
    expect(toneOf(0)).toBe("neutral");
  });
});
