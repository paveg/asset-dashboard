import { readFileSync } from "node:fs";
import { load, type Cheerio, type CheerioAPI } from "cheerio";
import { ASSET_TABLE, ASSET_TABLE_CLASS } from "../../scripts/minimize.ts";
import type { Account, Holding, Scenario, Transaction, TwinState } from "./scenario.ts";

// Renders the pages of the fake MoneyForward from the minimized templates in
// test/fixtures/twin: each list is rebuilt by cloning the template row of the
// right kind and writing the scenario's values over its placeholders, so the
// markup around every value is MoneyForward's own. A value the scenario asks
// for that no template row can show throws: the real pages never showed that
// kind of row, so the twin cannot say how MoneyForward marks it up.

type Root = ReturnType<CheerioAPI["root"]>[number];
type Node = Root["children"][number];
type Element = Extract<Node, { attribs: Record<string, string> }>;
type Text = Extract<Node, { data: string }>;
type Selection = Cheerio<Element>;

const templates = new Map<string, string>();
function template(name: string): CheerioAPI {
  let html = templates.get(name);
  if (html === undefined) {
    html = readFileSync(new URL(`../fixtures/twin/${name}`, import.meta.url), "utf8");
    templates.set(name, html);
  }
  return load(html);
}

const isText = (node: Node): node is Text => node.nodeType === 3;

function textNodes(selection: Selection): Text[] {
  const found: Text[] = [];
  const visit = (node: Node) => {
    if (isText(node)) found.push(node);
    else if ("children" in node && !("name" in node && node.name === "select")) {
      for (const child of node.children) visit(child);
    }
  };
  for (const element of selection.toArray()) visit(element);
  return found;
}

function where(selection: Selection): string {
  const element = selection.get(0);
  return element ? `<${element.name} class="${element.attribs.class ?? ""}">` : "(nothing)";
}

// Writes value over the first `placeholder` under the selection, keeping the
// text around it (a sign, 円, (振替)).
function put(selection: Selection, placeholder: string, value: string): void {
  const node = textNodes(selection).find((text) => text.data.includes(placeholder));
  if (!node) throw new Error(`twin: no ${placeholder} in ${where(selection)}`);
  node.data = node.data.replace(placeholder, value);
}

// Replaces the first non-blank text directly in the element, or gives an
// empty element the text.
function setText(selection: Selection, value: string): void {
  const element = selection.first();
  const node = element
    .contents()
    .toArray()
    .find((child): child is Text => isText(child) && child.data.trim() !== "");
  if (node) node.data = node.data.replace(/^(\s*)[\s\S]*?(\s*)$/, `$1${value}$2`);
  else if (element.length === 1 && element.children().length === 0) element.text(value);
  else throw new Error(`twin: no text to write in ${where(element)}`);
}

function setAttribute(selection: Selection, name: string, placeholder: string, value: string) {
  const current = selection.attr(name) ?? "";
  if (!current.includes(placeholder)) {
    throw new Error(`twin: no ${placeholder} in ${name} of ${where(selection)}`);
  }
  selection.attr(name, current.replace(placeholder, value));
}

const yen = (amount: number) => Math.abs(amount).toLocaleString("en-US");
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function dateParts(date: string) {
  const [year = "", month = "", day = ""] = date.split("-");
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
  return { year, month, day, weekday };
}

// Each placeholder no list wrote over, as a neutral value of its kind: today
// for a date, 0 for a number, an empty attribute, a data: URL that loads
// nothing.
function finish($: CheerioAPI, today: string, script: string): string {
  if (script) $("body").append(script);
  const { year, month, day, weekday } = dateParts(today);
  const dates: Record<string, string> = {
    "y/m/d": `${year}/${month}/${day}`,
    "y-m-d": `${year}-${month}-${day}`,
    y年m月d日: `${year}年${Number(month)}月${Number(day)}日`,
    y年m月: `${year}年${Number(month)}月`,
    m月d日: `${Number(month)}月${Number(day)}日`,
    "y/m": `${year}/${month}`,
    "y-m": `${year}-${month}`,
    "m/d(w)": `${month}/${day}(${weekday})`,
    "m/d": `${month}/${day}`,
    yyyy: year,
    m: String(Number(month)),
    d: String(Number(day)),
  };
  let ids = 0;
  return $.html().replace(/\{\{([^{}]+)\}\}/g, (_, kind: string) => {
    if (kind.startsWith("date:")) {
      const value = dates[kind.slice("date:".length)];
      if (value === undefined) throw new Error(`twin: unknown placeholder {{${kind}}}`);
      return value;
    }
    switch (kind) {
      case "text":
        return "x";
      case "yen":
      case "int":
        return "0";
      case "decimal":
        return "0.0";
      case "time":
        return "0:00";
      case "id":
        return `twin${++ids}`;
      case "url":
        return "data:,";
      case "attr":
        return "";
      default:
        throw new Error(`twin: unknown placeholder {{${kind}}}`);
    }
  });
}

// Behaviour the real pages get from MoneyForward's scripts, which skeletons
// leave out: a group change submits its form, and the cash flow buttons load
// another month without leaving the page. Hand-written, not MoneyForward's.
export const PAGE_SCRIPT = `<script data-twin>
document.addEventListener("change", (event) => {
  const select = event.target.closest('select[name="group_id_hash"]');
  if (select) select.form.submit();
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest(".fc-button-prev, .fc-button-next, .fc-button-today");
  if (!button) return;
  const move = ["prev", "next", "today"].find((name) => button.classList.contains("fc-button-" + name));
  const response = await fetch("/cf/fetch?move=" + move);
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  document.body.replaceWith(page.body);
});
</script>`;

export function visibleAccounts(scenario: Scenario, state: TwinState): Account[] {
  if (state.group === "0") return scenario.accounts;
  const group = scenario.groups.find(({ id }) => id === state.group);
  if (!group) throw new Error(`twin: no group ${state.group}`);
  return scenario.accounts.filter(({ id }) => group.accountIds.includes(id));
}

function accountName(scenario: Scenario, id: string): string {
  const account = scenario.accounts.find((candidate) => candidate.id === id);
  if (!account) throw new Error(`twin: no account ${id}`);
  return account.name;
}

// The top page (and /accounts): the group selector and the account list.
export function renderHome(scenario: Scenario, state: TwinState): string {
  const $ = template("home.html");

  const select = $('select[name="group_id_hash"]');
  select.closest("form").attr({ action: "/group", method: "post" });
  const plain = select.children("option:not([selected])").first().clone();
  const chosen = select.children("option[selected]").first().clone();
  select.empty();
  for (const { id, name } of [{ id: "0", name: "グループ選択なし" }, ...scenario.groups]) {
    const option = (id === state.group ? chosen : plain).clone().attr("value", id);
    setText(option, name);
    select.append(option);
  }

  // The first list holds manually added accounts, which no scenario has.
  const lists = $("ul.accounts-list");
  const list = lists.last();
  const heading = list.children("li.heading-category-name").first().clone();
  const linked = list
    .children("li.account")
    .filter((_, item) => $(item).find('.heading-accounts > a[href^="/accounts/show/"]').length > 0);
  const cardRow = linked.filter((_, item) => $(item).find("li.number.minus-color").length > 0);
  const plainRow = linked.filter(
    (_, item) => $(item).find("li.number:not(.minus-color)").length > 0,
  );
  const rowFor = (category: string) => (category === "カード" ? cardRow : plainRow).first().clone();
  lists.children("li.heading-category-name, li.account").remove();

  const byCategory = Map.groupBy(visibleAccounts(scenario, state), (account) => account.category);
  for (const [category, accounts] of byCategory) {
    const title = heading.clone();
    setText(title, category);
    list.append(title);
    for (const account of accounts) {
      const row = rowFor(category);
      const link = row.find(".heading-accounts > a").first();
      setAttribute(link, "href", "{{id}}", encodeURIComponent(account.id));
      setText(link, account.name);
      list.append(row);
    }
  }
  return finish($, scenario.today, PAGE_SCRIPT);
}

type RowKind = {
  direction: "in" | "out";
  transfer: "none" | "set" | "unset";
  excluded: boolean;
  manual: boolean;
  uncategorized: boolean;
};

// Columns of #cf-detail-table.
const CF = { date: 1, description: 2, amount: 3, account: 4, major: 5, minor: 6 };

// What a template row of /cf shows, read from its markup. An incoming
// transfer whose other side is 未設定 holds the editable 「未設定」 in
// .transfer_account_box_02, before a .transfer_account_box that names the
// row's own account: 未設定 can only be the other side.
function kindOfTemplate($: CheerioAPI, row: Element): RowKind {
  const cells = $(row).children("td");
  const account = cells.eq(CF.account);
  const box = account.children(".transfer_account_box");
  const otherSideFirst = account.children(".transfer_account_box_02");
  return {
    direction: cells.eq(CF.amount).text().includes("-") ? "out" : "in",
    transfer:
      otherSideFirst.length > 0
        ? "unset"
        : box.length === 0
          ? "none"
          : box.text().includes("未設定")
            ? "unset"
            : "set",
    excluded: $(row).hasClass("mf-grayout"),
    manual: account.hasClass("sub_account_id_hash"),
    uncategorized: cells.eq(CF.major).find(".btn-danger").length > 0,
  };
}

function kindOfTransaction(transaction: Transaction): RowKind {
  return {
    direction: transaction.amount < 0 ? "out" : "in",
    transfer:
      transaction.kind === "spending" ? "none" : transaction.counterpartId ? "set" : "unset",
    excluded: transaction.kind === "transfer" || transaction.excluded === true,
    manual: false,
    // MoneyForward marks 未分類 with a red button.
    uncategorized: transaction.kind === "spending" && transaction.major === "未分類",
  };
}

function lastDayOf(month: string): string {
  const [year = 0, monthNumber = 0] = month.split("-").map(Number);
  return String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0");
}

// /cf for one calendar month (月の開始日 1), newest transaction first.
export function renderCashFlow(
  scenario: Scenario,
  state: TwinState,
  month: string,
  withScript = true,
): string {
  const $ = template("cf.html");
  const [year = "", monthNumber = ""] = month.split("-");
  const last = lastDayOf(month);
  $(".fc-header-title h2").each((_, heading) =>
    setText($(heading), `${year}/${monthNumber}/01 - ${year}/${monthNumber}/${last}`),
  );
  $("a[href*='/cf/csv']").attr(
    "href",
    `/cf/csv?from=${year}/${monthNumber}/01&month=${Number(monthNumber)}&year=${year}`,
  );

  const body = $("#cf-detail-table > tbody");
  const rows = body
    .children("tr")
    .toArray()
    .map((row) => ({ row, kind: kindOfTemplate($, row) }));
  body.empty();

  const visible = new Set(visibleAccounts(scenario, state).map(({ id }) => id));
  const shown = scenario.transactions
    .filter((row) => row.date.startsWith(month) && visible.has(row.accountId))
    .toSorted((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const transaction of shown) {
    const wanted = kindOfTransaction(transaction);
    const match = rows.find(({ kind }) => JSON.stringify(kind) === JSON.stringify(wanted));
    if (!match) {
      throw new Error(`twin: the real pages hold no /cf row for ${JSON.stringify(wanted)}`);
    }
    const row = $(match.row).clone();
    row.attr("id", `js-transaction-${transaction.id}`);
    const cells = row.children("td");
    const { month: mm, day, weekday } = dateParts(transaction.date);
    setText(cells.eq(CF.date).find("span").first(), `${mm}/${day}(${weekday})`);
    setText(cells.eq(CF.description).find("span").first(), transaction.description);
    put(cells.eq(CF.amount), "{{yen}}", yen(transaction.amount));

    const account = cells.eq(CF.account);
    const name = accountName(scenario, transaction.accountId);
    if (transaction.kind === "transfer") {
      if (account.children(".transfer_account_box_02").length > 0) {
        setText(account.children(".transfer_account_box"), name);
      } else {
        setText(account, name);
      }
      if (transaction.counterpartId) {
        setText(
          account.children(".transfer_account_box"),
          accountName(scenario, transaction.counterpartId),
        );
      }
    } else {
      put(account, "{{text}}", name);
      put(cells.eq(CF.major), "{{text}}", transaction.major);
      put(cells.eq(CF.minor), "{{text}}", transaction.minor);
    }
    body.append(row);
  }
  return finish($, scenario.today, withScript ? PAGE_SCRIPT : "");
}

// A cell of an asset table: text, an amount in yen (signed), or a figure
// written as it is (a quantity, a rate).
type AssetCell = { text: string } | { yen: number } | { figure: string };

// The asset tables the crawler reads, by the class MoneyForward gives each
// (table-depo, ...): the section heading and the columns before 変更 and 削除.
// parse.ts finds a deposit's columns by header and a holding's by position.
type AssetTable = { kind: string; heading: string; headers: string[] };
const DEPOSITS: AssetTable = {
  kind: "depo",
  heading: "預金・現金",
  headers: ["種類・名称", "残高", "保有金融機関"],
};
const HOLDINGS: Record<Holding["kind"], AssetTable> = {
  株式: {
    kind: "eq",
    heading: "株式(現物)",
    headers: [
      "銘柄コード",
      "銘柄名",
      "保有数",
      "平均取得単価",
      "現在値",
      "評価額",
      "前日比",
      "評価損益",
      "評価損益率",
      "保有金融機関",
    ],
  },
  投資信託: {
    kind: "mf",
    heading: "投資信託",
    headers: [
      "銘柄名",
      "保有数",
      "平均取得単価",
      "基準価額",
      "評価額",
      "前日比",
      "評価損益",
      "評価損益率",
      "保有金融機関",
    ],
  },
};
const BUTTONS = ["変更", "削除"];

function holdingCells(holding: Holding, institution: string): AssetCell[] {
  const cost = holding.value - holding.gain;
  const unit = (amount: number) => Math.round(amount / holding.quantity);
  return [
    ...(holding.kind === "株式" ? [{ text: holding.code }] : []),
    { text: holding.name },
    { figure: holding.quantity.toLocaleString("en-US") },
    { yen: unit(cost) },
    { yen: unit(holding.value) },
    { yen: holding.value },
    { yen: holding.dailyChange },
    { yen: holding.gain },
    { figure: `${((holding.gain / cost) * 100).toFixed(2)}%` },
    { text: institution },
  ];
}

// /bs/portfolio: a section per asset table the scenario fills, each built
// from the one template section (minimize.ts folds MoneyForward's into it).
export function renderPortfolio(scenario: Scenario, state: TwinState): string {
  const $ = template("portfolio.html");
  const table = $(ASSET_TABLE);
  const section = table
    .parents("section")
    .filter((_, candidate) => $(candidate).children("h1.heading-normal").length > 0)
    .first();
  const header = table.find("thead tr").first();
  const sortable = header.children("th").filter((_, cell) => $(cell).find("a").length > 0);
  const plain = header.children("th").filter((_, cell) => $(cell).find("a").length === 0);
  const rows = table.find("tbody tr");
  const signed = (negative: boolean) =>
    rows.filter((_, row) => $(row).find("td.number").text().includes("-") === negative);
  const cellOf = (cell: AssetCell) => {
    if ("text" in cell) {
      const td = signed(false).children("td:not([class])").first().clone();
      setText(td, cell.text);
      return td;
    }
    const td = signed("yen" in cell && cell.yen < 0)
      .children("td.number")
      .first()
      .clone();
    if ("yen" in cell) put(td, "{{yen}}", yen(cell.yen));
    else setText(td, cell.figure);
    return td;
  };

  const visible = new Set(visibleAccounts(scenario, state).map(({ id }) => id));
  const holdings = scenario.holdings.filter(({ accountId }) => visible.has(accountId));
  const holdingLines = (kind: Holding["kind"]) =>
    holdings
      .filter((holding) => holding.kind === kind)
      .map((holding) => ({
        amount: holding.value,
        cells: holdingCells(holding, accountName(scenario, holding.accountId)),
      }));
  // Each table with its rows: their cells and what each adds to the 合計.
  const tables = [
    {
      ...DEPOSITS,
      lines: scenario.deposits
        .filter(({ accountId }) => visible.has(accountId))
        .map((deposit) => ({
          amount: deposit.balance,
          cells: [
            { text: deposit.name },
            { yen: deposit.balance },
            { text: accountName(scenario, deposit.accountId) },
          ],
        })),
    },
    { ...HOLDINGS.株式, lines: holdingLines("株式") },
    { ...HOLDINGS.投資信託, lines: holdingLines("投資信託") },
  ];

  for (const { kind, heading, headers, lines } of tables) {
    if (lines.length === 0) continue;
    const copy = section.clone();
    setText(copy.children("h1.heading-normal"), heading);
    const total = lines.reduce((sum, { amount }) => sum + amount, 0);
    put(copy.find("h1.heading-small"), "{{yen}}", yen(total));
    const asset = copy.find(ASSET_TABLE);
    setAttribute(asset, "class", ASSET_TABLE_CLASS, `table-${kind}`);
    const headerRow = asset.find("thead tr").first().empty();
    for (const label of headers) headerRow.append(setTextOf(sortable.first().clone(), label));
    for (const label of BUTTONS) headerRow.append(setTextOf(plain.first().clone(), label));
    const body = asset.children("tbody").empty();
    for (const { cells } of lines) {
      const row = signed(false).first().clone().empty();
      for (const cell of cells) row.append(cellOf(cell));
      BUTTONS.forEach(() => row.append(signed(false).children("td.button").first().clone()));
      body.append(row);
    }
    section.before(copy);
  }
  section.remove();
  return finish($, scenario.today, PAGE_SCRIPT);
}

function setTextOf(selection: Selection, value: string): Selection {
  setText(selection, value);
  return selection;
}

// /bs/history: a column per category and a row per date.
export function renderHistory(scenario: Scenario): string {
  const $ = template("history.html");
  const table = $("table.table-bordered").first();
  const header = table.find("thead tr").first();
  const column = header
    .children("th")
    .toArray()
    .findIndex((cell) => $(cell).text().trim() === "{{text}}");
  if (column < 0) throw new Error("twin: no category column in the history header");
  const categoryHeader = header.children("th").eq(column);
  for (const category of scenario.history.categories) {
    const cell = categoryHeader.clone();
    setText(cell, category);
    categoryHeader.before(cell);
  }
  categoryHeader.remove();

  const body = table.children("tbody");
  const monthEnd = body.children("tr").filter((_, row) => $(row).text().includes("月末"));
  const daily = body.children("tr").not(monthEnd);
  body.empty();
  for (const { date, monthEnd: isMonthEnd, amounts } of scenario.history.rows) {
    if (amounts.length !== scenario.history.categories.length) {
      throw new Error(`twin: history row ${date} does not match the categories`);
    }
    const row = (isMonthEnd ? monthEnd : daily).first().clone();
    const cells = row.children("th, td");
    const { year, month } = dateParts(date);
    setText(cells.eq(0), isMonthEnd ? `${year}-${month}月末` : date);
    put(cells.eq(1), "{{yen}}", yen(amounts.reduce((sum, amount) => sum + amount, 0)));
    const categoryCell = cells.eq(column);
    for (const amount of amounts) {
      const cell = categoryCell.clone();
      put(cell, "{{yen}}", yen(amount));
      categoryCell.before(cell);
    }
    categoryCell.remove();
    const link = row.find("a").last();
    setAttribute(link, "href", "{{date:y-m-d}}", date);
    if (isMonthEnd) put(link, "{{int}}", String(Number(month)));
    body.append(row);
  }
  return finish($, scenario.today, PAGE_SCRIPT);
}

// /bs/liability: the total of each kind, then each liability.
export function renderLiability(scenario: Scenario): string {
  const $ = template("liability.html");
  const summary = $("table.table-bordered").not(".table-det").first();
  const summaryRow = summary.find("tr").first().clone();
  summary.find("tr").remove();
  const total = scenario.liabilities.reduce((sum, { amount }) => sum + amount, 0);
  const byCategory = Map.groupBy(scenario.liabilities, ({ category }) => category);
  for (const [category, items] of byCategory) {
    const amount = items.reduce((sum, item) => sum + item.amount, 0);
    const row = summaryRow.clone();
    setText(row.find("th a"), category);
    put(row.children("td").eq(0), "{{yen}}", yen(amount));
    put(row.children("td").eq(1), "{{decimal}}", ((amount / total) * 100).toFixed(1));
    summary.children("tbody").append(row);
  }

  const detail = $("table.table-det");
  const headers = detail
    .find("thead th")
    .toArray()
    .map((cell) => $(cell).text().trim());
  const columnOf = (label: string) => headers.indexOf(label);
  const body = detail.children("tbody");
  const detailRow = body.children("tr").first().clone();
  body.empty();
  for (const { category, name, institution, amount } of scenario.liabilities) {
    const row = detailRow.clone();
    const cells = row.children("td");
    setText(cells.eq(columnOf("種類")), category);
    setText(cells.eq(columnOf("名称・説明")), name);
    put(cells.eq(columnOf("残高")), "{{yen}}", yen(amount));
    setText(cells.eq(columnOf("保有金融機関")), institution);
    body.append(row);
  }
  return finish($, scenario.today, PAGE_SCRIPT);
}

// /accounts/show/<id> of a card: its next withdrawal, or 未定.
export function renderCard(scenario: Scenario, account: Account): string {
  const $ = template("card.html");
  const section = $("section.accounts-form").first();
  setText(section.children("h1.show-title"), account.name);

  const headings = section.children("h1.heading-small");
  const undecided = headings.filter((_, heading) => $(heading).text().includes("未定"));
  const total = headings.filter((_, heading) => $(heading).text().includes("{{yen}}"));
  const body = section.find("> table > tbody");
  const withdrawalCell = (row: Element) => $(row).children("td").eq(3);
  const noAmount = body
    .children("tr")
    .filter((_, row) => withdrawalCell(row).text().trim() === "-");
  const amountRow = body
    .children("tr")
    .filter((_, row) => withdrawalCell(row).text().includes("{{yen}}"));

  const withdrawal = scenario.cards[account.id] ?? "未定";
  if (withdrawal === "未定") {
    total.remove();
    amountRow.remove();
  } else {
    undecided.remove();
    noAmount.remove();
    put(total, "{{yen}}", yen(withdrawal.amount));
    const cell = amountRow.children("td").eq(3);
    put(cell, "{{yen}}", yen(withdrawal.amount));
    put(cell, "{{date:y/m/d}}", withdrawal.date.replaceAll("-", "/"));
  }
  return finish($, scenario.today, PAGE_SCRIPT);
}
