import { describe, expect, it } from "vitest";
import { heightAt, parseHeights, rememberHeight, type SettledHeights } from "./settled-heights.ts";

describe("rememberHeight", () => {
  it("keeps the four widths used last, a narrower new one included", () => {
    let heights: SettledHeights = [];
    for (const width of [1280, 1440, 1920, 2560, 390]) {
      heights = rememberHeight(heights, width, width / 2);
    }
    expect(heights.map(([width]) => width)).toEqual([1440, 1920, 2560, 390]);
    expect(heightAt(heights, 390)).toBe(195);
    expect(heightAt(heights, 1280)).toBeUndefined();
  });

  it("moves a width stored again to the newest, with its new height", () => {
    const heights = rememberHeight(
      rememberHeight(rememberHeight([], 390, 600), 1280, 800),
      390,
      650,
    );
    expect(heights).toEqual([
      [1280, 800],
      [390, 650],
    ]);
  });
});

describe("parseHeights", () => {
  it("reads what rememberHeight stored", () => {
    const heights = rememberHeight([], 390, 600);
    expect(parseHeights(JSON.stringify(heights))).toEqual(heights);
  });

  it("reads nothing from missing, broken or old storage", () => {
    expect(parseHeights(null)).toEqual([]);
    expect(parseHeights("{")).toEqual([]);
    expect(parseHeights(JSON.stringify({ 390: 600 }))).toEqual([]);
  });
});
