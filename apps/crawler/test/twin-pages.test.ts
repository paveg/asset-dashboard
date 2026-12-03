import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ASSET_TABLE_CLASS,
  minimize,
  PAGES,
  repeatedKinds,
  repeatedShapes,
  shownCategories,
} from "../scripts/minimize.ts";
import { skeleton } from "../scripts/skeleton.ts";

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

  it("the checks catch an asset class in a table's class, a header or an attribute", () => {
    const portfolio = readFileSync(new URL("portfolio.html", TWIN), "utf8");
    const cf = readFileSync(new URL("cf.html", TWIN), "utf8");
    const assetTable = /(<section class="bs-detail"[\s\S]*?<\/section>\s*<\/section>)/;
    const kept = assetTable.exec(portfolio)?.[1] ?? "";
    expect(kept).toContain(ASSET_TABLE_CLASS);
    // A second section of another asset class, as the page lists one per
    // class the user holds.
    const pension = kept.replace(ASSET_TABLE_CLASS, "table-pns");
    expect(shownCategories(portfolio.replace(assetTable, `$1${pension}`))).toEqual(["table-pns"]);
    expect(shownCategories(portfolio.replace(ASSET_TABLE_CLASS, "table-eq"))).toEqual(["table-eq"]);
    expect(
      shownCategories(portfolio.replace(/<th([^>]*)>\{\{text\}\}/, "<th$1>銘柄コード")),
    ).toEqual(["銘柄コード"]);
    expect(
      shownCategories(cf.replace(/(<tr class="transaction_list[^>]*)>/, '$1 title="食費 / 外食">')),
    ).toEqual(["食費", "外食"]);
  });

  it("the checks catch a count in repeated texts or a list in one text", () => {
    const cf = readFileSync(new URL("cf.html", TWIN), "utf8");
    const cell = /<td([^>]*)>\{\{text\}\}<\/td>/;
    expect(cf).toMatch(cell);
    expect(repeatedShapes(cf.replace(cell, "<td$1>{{text}}<br>{{text}}</td>"))).not.toEqual([]);
    expect(repeatedShapes(cf.replace(cell, "<td$1>{{text}}、{{text}}</td>"))).not.toEqual([]);
  });
});

const body = (html: string) => /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? "";
const assetSection = (kind: string, header: string) =>
  `<section><h1 class="heading-normal">x</h1><table class="table table-${kind}"><thead><tr><th>${header}</th></tr></thead><tbody><tr><td>{{text}}</td></tr></tbody></table></section>`;
const cashFlowRow = (description: string, account: string) =>
  `<tr id="js-transaction-1" class="transaction_list"><td>x</td><td class="date"><span>11/20(金)</span></td><td class="content"><span>${description}</span></td><td class="number"><span>-5,000</span></td><td class="note">${account}</td><td>食費</td><td>外食</td></tr>`;

describe("minimize", () => {
  it("folds the asset tables into one that names no class", () => {
    const html = minimize(
      `<body>${assetSection("depo", "種類・名称")}${assetSection("eq", "銘柄コード")}${assetSection("pns", "名称")}</body>`,
      { fold: true },
    );
    expect(body(html)).toBe(
      `<section><h1 class="heading-normal">x</h1><table class="table ${ASSET_TABLE_CLASS}"><thead><tr><th>{{text}}</th></tr></thead><tbody><tr><td>{{text}}</td></tr></tbody></table></section>`,
    );
    expect(shownCategories(html)).toEqual([]);
  });

  it("keeps one of the texts that count the items of a cell", () => {
    const html = minimize(
      skeleton(
        "<body><p>みずほ<br>楽天<br>三井<br>住信</p><p>食費、日用品、交通費、旅行</p></body>",
      ),
    );
    expect(body(html)).toBe("<p>{{text}}<br></p><p>{{text}}</p>");
    expect(repeatedShapes(html)).toEqual([]);
  });

  it("leaves no label-only data in a cash flow row", () => {
    const cf = PAGES.find((page) => page.out === "cf.html");
    const html = minimize(
      skeleton(
        `<body><table id="cf-detail-table"><tbody>${cashFlowRow("水木", "金本")}${cashFlowRow("スーパー", "日本円")}</tbody></table></body>`,
      ),
      { rows: cf?.rows },
    );
    expect(html).not.toMatch(/水|木|金|本|日|円/);
    expect(shownCategories(html)).toEqual([]);
    expect(repeatedKinds(html, cf?.rows ?? [])).toEqual([]);
  });
});
