import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAGES, repeatedKinds, repeatedShapes, shownCategories } from "../scripts/minimize.ts";

const TWIN = new URL("fixtures/twin/", import.meta.url);
const committed = readdirSync(TWIN).filter((name) => name.endsWith(".html"));

describe("the committed twin pages", () => {
  it("are the pages minimize.ts writes", () => {
    expect(committed.toSorted()).toEqual(PAGES.map((page) => page.out).toSorted());
  });

  // A refresh that skipped minimize.ts would publish how many rows,
  // accounts and cards the user has, and which categories they use.
  it.each(PAGES)("$out holds one row of each shape and kind, and no category", (page) => {
    const html = readFileSync(new URL(page.out, TWIN), "utf8");
    expect(repeatedShapes(html)).toEqual([]);
    expect(repeatedKinds(html, page.rows ?? [])).toEqual([]);
    expect(shownCategories(html)).toEqual([]);
  });

  it("the checks catch a repeated row, a repeated column and a category", () => {
    const cf = readFileSync(new URL("cf.html", TWIN), "utf8");
    const history = readFileSync(new URL("history.html", TWIN), "utf8");
    const row = /(<tr class="transaction_list[\s\S]*?<\/tr>)/;
    expect(repeatedShapes(cf.replace(row, "$1$1"))).not.toEqual([]);
    expect(repeatedShapes(history.replace(/(<th>\{\{text\}\}<\/th>)/, "$1$1"))).not.toEqual([]);
    expect(shownCategories(cf.replace(row, "$1<tr><td>食費</td></tr>"))).toEqual(["食費"]);
  });
});
