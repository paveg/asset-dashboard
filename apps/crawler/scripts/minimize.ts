import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { load, type CheerioAPI } from "cheerio";
import { LABELS } from "./skeleton.ts";

// Turns the skeletons of one crawl (skeleton.ts) into the page templates the
// fake MoneyForward renders from, keeping one element per shape so that a
// published template shows how MoneyForward marks up each kind of row but not
// how many rows, accounts or cards the user has, nor which categories.
//
// - The date picker, which MoneyForward's scripts draw after the page loads
//   and no parser reads, goes: its weekday headers repeat by design.
// - Every text that names a category (the LABELS groups marked category)
//   becomes {{text}}.
// - The asset class tables of /bs/portfolio (table-depo, table-eq, ...),
//   one section per class the user holds, fold into the first one, classed
//   table-{{kind}} and with {{text}} in its header cells.
// - In each table, a run of adjacent header cells of one shape (the asset
//   history's category columns) keeps its first column only.
// - Of the rows the parsers read, a row of the same kind as an earlier one is
//   dropped. A row's kind is its classes and the shapes of the parts the
//   parser reads its direction from (a transaction's amount, account and
//   category cells), so rows that differ elsewhere still count as one.
// - Among the children of any other element but a table row, a child whose
//   shape matches an earlier sibling's is dropped, and so is a text equal to
//   an earlier sibling text. In a text, a run of one placeholder joined by
//   list separators ({{text}}、{{text}}) becomes one.
// - Pages read more than once (the cash flow months, the card pages) become
//   one template whose rows are the union of theirs.
//
// A shape is the element's tag, classes, attribute names, the values of
// href and action, and its children's shapes; text counts only for the
// labels and signs in it, so two rows that differ only in their values match.
//
// Usage: node apps/crawler/scripts/minimize.ts <skeleton-dir> <out-dir>

type Merge = { container: string; children: string };
type Rows = { rows: string; parts: string[] };
type Page = { out: string; inputs: RegExp; merge?: Merge[]; rows?: Rows[]; fold?: true };

// The class of the one asset table left on /bs/portfolio, which the fake
// MoneyForward sets to each class it shows.
export const ASSET_TABLE_CLASS = "table-{{kind}}";
export const ASSET_TABLE = `table[class~="${ASSET_TABLE_CLASS}"]`;
// Classes of MoneyForward's tables that name no asset class.
const TABLE_CLASSES = new Set([
  "table-bordered",
  "table-condensed",
  "table-striped",
  "table-hover",
  "table-det",
  "table-autofilter",
  "table-autosort",
  "table-autosort:1",
  "table-filterable",
  "table-filtered",
  "table-sortable",
  "table-sortable:numeric",
  "table-sortable:string",
  "table-sorted-desc",
  ASSET_TABLE_CLASS,
]);
// table-depo, table-eq, table-pns, ...: a table of one asset class.
const isAssetClass = (token: string) => token.startsWith("table-") && !TABLE_CLASSES.has(token);

export const PAGES: Page[] = [
  {
    out: "home.html",
    inputs: /^home\.html$/,
    rows: [
      {
        rows: "ul.accounts-list > li.account",
        parts: [".heading-accounts > a:first-child", "ul.amount > li.number"],
      },
    ],
  },
  {
    out: "portfolio.html",
    inputs: /^portfolio\.html$/,
    fold: true,
    rows: [{ rows: `${ASSET_TABLE} > tbody > tr`, parts: ["> td.number"] }],
  },
  { out: "history.html", inputs: /^history\.html$/ },
  {
    out: "liability.html",
    inputs: /^liability\.html$/,
    rows: [{ rows: "table.table-det > tbody > tr", parts: ["> td.number"] }],
  },
  {
    out: "cf.html",
    inputs: /^cf-.+\.html$/,
    merge: [{ container: "#cf-detail-table > tbody", children: "tr" }],
    // The amount, account and 大項目 cells.
    rows: [
      {
        rows: "#cf-detail-table > tbody > tr",
        parts: ["> td:nth-child(4)", "> td:nth-child(5)", "> td:nth-child(6)"],
      },
    ],
  },
  {
    out: "card.html",
    inputs: /^card-\d+\.html$/,
    merge: [
      { container: "section.accounts-form", children: "h1.heading-small" },
      { container: "section.accounts-form > table > tbody", children: "tr" },
    ],
    // The 引き落とし予定額 cell.
    rows: [{ rows: "section.accounts-form > table > tbody > tr", parts: ["> td:nth-child(4)"] }],
  },
];

const escape = (label: string) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CATEGORY = new RegExp(
  LABELS.filter((group) => group.category)
    .flatMap((group) => group.labels)
    .toSorted((a, b) => b.length - a.length)
    .map(escape)
    .join("|"),
  "g",
);
const PLACEHOLDER = /\{\{[^{}]+\}\}/g;
// One placeholder over and over, joined by nothing but list separators.
const RUN = /(\{\{[^{}]+\}\})(?:[\s、,，・/／|｜]*\1)+/g;

type Root = ReturnType<CheerioAPI["root"]>[number];
type Node = Root["children"][number];
type Element = Extract<Node, { attribs: Record<string, string> }>;

const isElement = (node: Node | Root): node is Element => "attribs" in node;
const isText = (node: Node): node is Extract<Node, { data: string }> => node.nodeType === 3;
const classesOf = (element: Element) => (element.attribs.class ?? "").split(/\s+/).filter(Boolean);
const textKey = (data: string) => data.replace(/\s+/g, " ").trim();

// Each category outside a placeholder becomes {{text}}.
function hideCategories(data: string): string {
  return data
    .split(/(\{\{[^{}]+\}\})/)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(CATEGORY, "{{text}}")))
    .join("");
}

function textShape(data: string): string {
  const shape = data
    .replace(PLACEHOLDER, "P")
    .replace(/[*＊]+/g, "*")
    .replace(/\s+/g, " ")
    .replace(/P( ?P)+/g, "P")
    .trim();
  return shape === "P" ? "" : shape;
}

const KEPT_VALUES = new Set(["href", "action"]);

function attributeShape(name: string, value: string): string {
  if (name === "class") return `class=${value.split(/\s+/).filter(Boolean).toSorted().join(".")}`;
  if (KEPT_VALUES.has(name)) return `${name}=${value}`;
  return value === "" || value.includes("{{") ? name : `${name}=${value}`;
}

export function shapeOf(node: Node, cache = new Map<Node, string>()): string {
  const cached = cache.get(node);
  if (cached !== undefined) return cached;
  let shape = "";
  if (isText(node)) shape = textShape(node.data);
  else if (isElement(node)) {
    const attributes = Object.entries(node.attribs)
      .map(([name, value]) => attributeShape(name, value))
      .toSorted()
      .join(" ");
    const children = node.children
      .map((child) => shapeOf(child, cache))
      .filter((child) => child !== "")
      .join("");
    shape = `<${node.name} ${attributes}>${children}</${node.name}>`;
  }
  cache.set(node, shape);
  return shape;
}

function removeWithTrailingSpace(node: Node): void {
  const next = node.next;
  if (next && isText(next) && next.data.trim() === "") next.data = "";
  const parent = node.parent;
  if (parent) parent.children.splice(parent.children.indexOf(node), 1);
  node.parent = null;
}

function cellsOf(row: Element): Element[] {
  return row.children.filter(isElement).filter((cell) => cell.name === "th" || cell.name === "td");
}

// Drops all but the first column of each run of same-shaped header cells,
// when every row of the table has one cell per header cell.
function collapseColumns($: CheerioAPI, table: Element): void {
  const rows = $(table).find("tr").toArray().filter(isElement);
  const header = rows.find((row) => cellsOf(row).every((cell) => cell.name === "th"));
  if (!header) return;
  const width = cellsOf(header).length;
  const sameWidth = rows.every((row) => {
    const cells = cellsOf(row);
    return cells.length === width && cells.every((cell) => !cell.attribs.colspan);
  });
  if (!sameWidth) return;
  const shapes = cellsOf(header).map((cell) => shapeOf(cell));
  const dropped = new Set(
    shapes.flatMap((shape, column) => (column > 0 && shapes[column - 1] === shape ? [column] : [])),
  );
  if (dropped.size === 0) return;
  for (const row of rows) {
    for (const [column, cell] of cellsOf(row).entries()) {
      if (dropped.has(column)) removeWithTrailingSpace(cell);
    }
  }
}

function collapseSiblings(node: Node): void {
  if (!isElement(node) && node.nodeType !== 9) return;
  if (!("children" in node)) return;
  for (const child of node.children.slice()) collapseSiblings(child);
  if (isElement(node) && node.name === "tr") return;
  const seen = new Set<string>();
  for (const child of node.children.slice()) {
    if (isText(child)) {
      child.data = child.data.replace(RUN, "$1");
      const key = `text ${textKey(child.data)}`;
      if (key === "text ") continue;
      if (seen.has(key)) child.data = "";
      else seen.add(key);
      continue;
    }
    if (!isElement(child)) continue;
    const shape = shapeOf(child);
    if (seen.has(shape)) removeWithTrailingSpace(child);
    else seen.add(shape);
  }
}

// The section of each asset table after the first goes; the first stays as
// the template of every asset class.
function foldAssetTables($: CheerioAPI): void {
  const tables = $("table")
    .toArray()
    .filter(isElement)
    .filter((table) => classesOf(table).some(isAssetClass));
  const [first, ...rest] = tables;
  if (!first) return;
  for (const table of rest) {
    const section = $(table)
      .parents("section")
      .filter((_, candidate) => $(candidate).children("h1.heading-normal").length > 0)
      .first();
    (section.length > 0 ? section : $(table)).remove();
  }
  first.attribs.class = classesOf(first)
    .map((token) => (isAssetClass(token) ? ASSET_TABLE_CLASS : token))
    .join(" ");
  for (const cell of $(first).find("th").toArray()) {
    for (const text of $(cell).contents().toArray()) {
      if (isText(text) && text.data.trim() !== "") {
        text.data = text.data.replace(/\S(?:[\s\S]*\S)?/, "{{text}}");
      }
    }
  }
}

function kindOf($: CheerioAPI, row: Element, parts: string[]): string {
  const classes = (row.attribs.class ?? "").split(/\s+/).filter(Boolean).toSorted();
  const shapes = parts.map((part) => {
    const [element] = $(row).find(part).toArray();
    return element ? shapeOf(element) : "-";
  });
  return JSON.stringify([classes, shapes]);
}

// Keeps the first row of each kind under each parent.
function collapseRows($: CheerioAPI, { rows, parts }: Rows): void {
  const seen = new Map<Node, Set<string>>();
  for (const row of $(rows).toArray().filter(isElement)) {
    const parent = row.parent;
    if (!parent) continue;
    const kinds = seen.get(parent) ?? new Set<string>();
    seen.set(parent, kinds);
    const kind = kindOf($, row, parts);
    if (kinds.has(kind)) removeWithTrailingSpace(row);
    else kinds.add(kind);
  }
}

function hideAllCategories(node: Node): void {
  if (isText(node)) node.data = hideCategories(node.data);
  else if ("children" in node) for (const child of node.children) hideAllCategories(child);
}

export function minimize(
  html: string,
  {
    others = [],
    merge = [],
    rows = [],
    fold = false,
  }: { others?: string[]; merge?: Merge[]; rows?: Rows[]; fold?: boolean } = {},
): string {
  const $ = load(html);
  for (const other of others) {
    const $other = load(other);
    for (const { container, children } of merge) {
      const target = $(container).first();
      const extra = $other(container).first().children(children);
      const last = target.children(children).last();
      if (last.length > 0) last.after(extra);
      else target.append(extra);
    }
  }
  $("div.datepicker").remove();
  for (const root of $.root()) hideAllCategories(root);
  if (fold) foldAssetTables($);
  for (const table of $("table").toArray()) collapseColumns($, table);
  for (const spec of rows) collapseRows($, spec);
  for (const root of $.root()) collapseSiblings(root);
  return $.html();
}

// Rows of one kind under one parent, as "<rows selector> (<count>)". Empty
// for a minimized page.
export function repeatedKinds(html: string, specs: Rows[]): string[] {
  const $ = load(html);
  return specs.flatMap(({ rows, parts }) => {
    const byParent = Map.groupBy($(rows).toArray().filter(isElement), (row) => row.parent);
    return [...byParent.values()].flatMap((siblings) => {
      const kinds = siblings.map((row) => kindOf($, row, parts));
      const repeats = kinds.length - new Set(kinds).size;
      return repeats > 0 ? [`${rows} (${repeats})`] : [];
    });
  });
}

// Elements with two children of one shape or two equal texts, table rows
// with two adjacent header cells of one shape, and texts that repeat a
// placeholder. Empty for a minimized page.
export function repeatedShapes(html: string): string[] {
  const $ = load(html);
  const repeated: string[] = [];
  const run = new RegExp(RUN.source);
  for (const element of $("*").toArray().filter(isElement)) {
    const children = $(element).children().toArray().filter(isElement);
    const shapes = children.map((child) => shapeOf(child));
    const texts = element.children
      .filter(isText)
      .map((text) => textKey(text.data))
      .filter((text) => text !== "");
    const repeats =
      new Set(texts).size < texts.length ||
      texts.some((text) => run.test(text)) ||
      (element.name === "tr"
        ? shapes.some((shape, i) => i > 0 && children[i]?.name === "th" && shape === shapes[i - 1])
        : new Set(shapes).size < shapes.length);
    if (repeats) {
      const id = element.attribs.id ? `#${element.attribs.id}` : "";
      const classes = (element.attribs.class ?? "").split(/\s+/).filter(Boolean);
      repeated.push([element.name + id, ...classes].join("."));
    }
  }
  return repeated;
}

// The category names a page's texts and attribute values still show, and
// the classes of tables that name an asset class. Empty for a minimized page.
export function shownCategories(html: string): string[] {
  const $ = load(html);
  const elements = $("*").toArray().filter(isElement);
  const texts = [
    ...$("*")
      .contents()
      .toArray()
      .flatMap((node) => (isText(node) ? [node.data] : [])),
    ...elements.flatMap((element) => Object.values(element.attribs)),
  ].map((text) => text.replace(PLACEHOLDER, ""));
  const classes = elements.flatMap((element) => classesOf(element).filter(isAssetClass));
  return [...new Set([...texts.flatMap((text) => text.match(CATEGORY) ?? []), ...classes])];
}

const label = (element: Element) =>
  [element.name, ...(element.attribs.class ?? "").split(/\s+/).filter(Boolean)].join(".");

// The rows of each table and the items of each list, for the report.
export function rowCounts(html: string): string[] {
  const $ = load(html);
  return [
    ...$("table")
      .toArray()
      .map((table) => `${label(table)}: ${$(table).find("tbody > tr").length} rows`),
    ...$("ul.accounts-list")
      .toArray()
      .map((list) => `${label(list)}: ${$(list).children("li.account").length} accounts`),
  ];
}

async function main([input, output]: string[]): Promise<void> {
  if (!input || !output) throw new Error("usage: minimize.ts <skeleton-dir> <out-dir>");
  const names = (await readdir(input)).toSorted();
  await mkdir(output, { recursive: true });
  for (const page of PAGES) {
    const [first, ...rest] = await Promise.all(
      names
        .filter((name) => page.inputs.test(name))
        .map((name) => readFile(path.join(input, name), "utf8")),
    );
    if (first === undefined) throw new Error(`no input for ${page.out}`);
    const html = minimize(first, {
      others: rest,
      merge: page.merge,
      rows: page.rows,
      fold: page.fold,
    });
    await writeFile(path.join(output, page.out), html);
    console.log(`== ${page.out}\n${rowCounts(html).join("\n")}`);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
