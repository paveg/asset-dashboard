import * as v from "valibot";

// The heights a box settled at, one per window width, oldest first.
export type SettledHeights = [width: number, height: number][];

// How many widths a box remembers: a phone turned either way and a window
// or two.
const KEPT = 4;

const heightsSchema = v.array(v.tuple([v.number(), v.number()]));

// Storage is outside the app, so what it holds is parsed. Anything else,
// such as the per-width object an earlier version stored, reads as nothing.
export function parseHeights(raw: string | null): SettledHeights {
  try {
    const parsed = v.safeParse(heightsSchema, JSON.parse(raw ?? "[]"));
    return parsed.success ? parsed.output : [];
  } catch {
    return [];
  }
}

export function heightAt(heights: SettledHeights, width: number): number | undefined {
  return heights.find(([stored]) => stored === width)?.[1];
}

// The heights with `height` at `width` as the newest, the oldest width
// dropped past the limit.
export function rememberHeight(
  heights: SettledHeights,
  width: number,
  height: number,
): SettledHeights {
  const next: SettledHeights = [...heights.filter(([stored]) => stored !== width), [width, height]];
  return next.slice(-KEPT);
}
