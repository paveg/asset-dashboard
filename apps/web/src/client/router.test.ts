import { describe, expect, it } from "vitest";
import { normalizePath, routeOf } from "./router.ts";

describe("routeOf", () => {
  it("finds each screen with or without a trailing slash", () => {
    expect(routeOf("/monthly").page).toBe("monthly");
    expect(routeOf("/monthly/").page).toBe("monthly");
    expect(routeOf("/investments//").page).toBe("investments");
    expect(routeOf("/").page).toBe("home");
    expect(routeOf("/settings").page).toBe("settings");
    expect(routeOf("/balance-sheet/").page).toBe("balance-sheet");
  });

  it("shows home for an unknown path", () => {
    expect(routeOf("/nope").page).toBe("home");
    expect(routeOf("/monthly/x").page).toBe("home");
  });
});

describe("normalizePath", () => {
  it("drops trailing slashes and keeps the root", () => {
    expect(normalizePath("/monthly/")).toBe("/monthly");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("//")).toBe("/");
  });
});
