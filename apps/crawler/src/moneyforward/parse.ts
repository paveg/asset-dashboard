import { load, type CheerioAPI } from "cheerio";

// Pure parsers for the HTML of MoneyForward ME pages. They read only the
// structure that the selectors below name and throw PageShapeError when a page
// lacks it, so a layout change stops the run instead of ingesting partial
// data. Error messages name the page and row, never a value from it.

export class PageShapeError extends Error {
  override name = "PageShapeError";
}

export type MfAccount = { mfId: string; name: string; category: string };

export type MfTransaction = {
  mfId: string;
  date: string;
  amount: number;
  categoryMajor: string;
  categoryMinor: string | null;
  description: string;
  isTransfer: boolean;
  excluded: boolean;
  accountName: string;
  // The other side of a transfer, or null when it is 「未設定」 or the row is
  // not a transfer.
  counterpartName: string | null;
};

// month is the one MoneyForward labels the page with. start and end bound the
// period shown, which starts on another day when the user moved 月の開始日.
export type CashFlowPage = {
  month: string;
  start: string;
  end: string;
  transactions: MfTransaction[];
};

export type AssetRow = {
  category: string;
  accountMfId: string | null;
  institution: string;
  balance: number;
};

export type HoldingRow = {
  kind: "株式" | "投資信託";
  code: string | null;
  name: string;
  accountMfId: string | null;
  institution: string;
  value: number;
  gain: number | null;
  dailyChange: number | null;
};

export type Portfolio = { assets: AssetRow[]; holdings: HoldingRow[] };

export type CardWithdrawal = {
  statementMonth: string;
  date: string;
  amount: number;
  confirmed: boolean;
};

// One row of /bs/history: each asset category's total on a date.
export type AssetHistoryRow = {
  date: string;
  categories: { category: string; amount: number }[];
};

// One row of /bs/liability's detail table.
export type LiabilityRow = {
  category: string;
  name: string;
  institution: string;
  amount: number;
};

const ACCOUNT_PATH = /\/accounts\/(?:show(?:_manual)?|edit)\/([^/?#]+)/;

// The top page's sidebar lists every registered account under a heading for
// its category (銀行, カード, 証券, ...).
export function parseAccountList(html: string): MfAccount[] {
  const $ = load(html);
  const lists = $(".facilities.accounts-list").toArray();
  if (lists.length === 0) throw new PageShapeError("account list not found on the top page");

  const accounts: MfAccount[] = [];
  for (const list of lists) {
    let category = "";
    for (const child of $(list).children().toArray()) {
      const entry = $(child);
      if (entry.hasClass("heading-category-name")) {
        category = text(entry.text());
        continue;
      }
      if (!entry.hasClass("account")) continue;
      const link = entry.find(".heading-accounts a").first();
      const mfId = ACCOUNT_PATH.exec(link.attr("href") ?? "")?.[1];
      const name = text(link.text());
      if (mfId && name && category) {
        accounts.push({ mfId: decodeURIComponent(mfId), name, category });
      }
    }
  }
  return accounts;
}

// Columns of #cf-detail-table on /cf.
const CF = { date: 1, description: 2, amount: 3, account: 4, major: 5, minor: 6 } as const;

export function parseCashFlowPage(html: string): CashFlowPage {
  const $ = load(html);
  const header = text($(".fc-header-title h2").first().text());
  const month =
    monthFromCsvHref($("a[href*='/cf/csv']").first().attr("href")) ?? monthFromHeader(header);
  if (!month) throw new PageShapeError("cash flow month not found");
  if ($("#cf-detail-table").length === 0) {
    throw new PageShapeError("cash flow table not found");
  }
  const period = periodOf(header, month);

  const transactions = $("#cf-detail-table tbody > tr")
    .toArray()
    .map((row, index): MfTransaction => {
      const cells = $(row).children("td");
      const cell = (column: number) => cells.eq(column);
      const where = `cash flow ${month} row ${index + 1}`;

      const mfId = /^js-transaction-(.+)$/.exec($(row).attr("id") ?? "")?.[1];
      if (!mfId) throw new PageShapeError(`${where}: transaction id not found`);

      const date = resolveDate(text(cell(CF.date).text()), period);
      if (!date) throw new PageShapeError(`${where}: date not readable`);

      const amountCell = cell(CF.amount);
      const amountText = text(amountCell.text());
      const magnitude = parseYen(amountText);
      if (magnitude === null) throw new PageShapeError(`${where}: amount not readable`);
      // A transfer writes 「-」 on money leaving and nothing on money coming
      // in, with no class to tell them apart.
      const amount = hasSign(amountText)
        ? magnitude
        : amountText.includes("振替")
          ? magnitude
          : signBy($.html(amountCell), magnitude);

      const accountCell = cell(CF.account);
      const transferBox = accountCell.find(".transfer_account_box");
      const otherSideFirst = accountCell.find(".transfer_account_box_02");
      const noform = accountCell.find("div.noform span").first();
      // A transfer names this row's own account first and the other side, as
      // set on MoneyForward (「未設定」 until chosen), in .transfer_account_box.
      // On the live page a bank's 「口座振替 ビューカード」 row reads
      // 「<bank> <box>VIEW CARD</box>」. An incoming transfer can instead
      // hold the editable 「未設定」 in .transfer_account_box_02, before a
      // .transfer_account_box that names the row's own account.
      const accountName = text(
        otherSideFirst.length > 0
          ? transferBox.text()
          : transferBox.length > 0
            ? accountCell.clone().find(".transfer_account_box").remove().end().text()
            : noform.length > 0
              ? noform.text()
              : accountCell.text(),
      );

      const counterpart = text((otherSideFirst.length > 0 ? otherSideFirst : transferBox).text());
      const counterpartName = counterpart === "" || counterpart === "未設定" ? null : counterpart;

      const major = text(cell(CF.major).text());
      const minor = text(cell(CF.minor).text());
      const isTransfer = transferBox.length > 0 || amountText.includes("振替") || major === "";

      return {
        mfId,
        date,
        amount,
        categoryMajor: major || "振替",
        categoryMinor: minor || null,
        description: text(cell(CF.description).text()),
        isTransfer,
        excluded: $(row).hasClass("mf-grayout"),
        accountName,
        counterpartName,
      };
    });

  return { month, ...period, transactions };
}

// Column positions on /bs/portfolio, as hiroppy/mf-dashboard reads them.
const STOCK = { code: 0, name: 1, value: 5, dailyChange: 6, gain: 7, institution: 9 } as const;
const FUND = { name: 0, value: 4, dailyChange: 5, gain: 6, institution: 8 } as const;
const DEPOSIT_HEADERS = {
  name: ["種類・名称", "名称"],
  balance: ["残高"],
  institution: ["保有金融機関"],
};

export function parsePortfolio(html: string): Portfolio {
  const $ = load(html);
  if ($("table.table-depo, table.table-eq, table.table-mf").length === 0) {
    throw new PageShapeError("no asset table found on the portfolio page");
  }

  const assets: AssetRow[] = [];
  for (const [tableIndex, table] of $("table.table-depo").toArray().entries()) {
    const category = sectionTitle($, table) || "預金・現金";
    const headers = $(table)
      .find("thead th")
      .toArray()
      .map((th) => text($(th).text()));
    const column = (labels: string[]) => headers.findIndex((header) => labels.includes(header));
    const nameColumn = column(DEPOSIT_HEADERS.name);
    const balanceColumn = column(DEPOSIT_HEADERS.balance);
    const institutionColumn = column(DEPOSIT_HEADERS.institution);
    if (nameColumn < 0 || balanceColumn < 0 || institutionColumn < 0) {
      throw new PageShapeError(`deposit table ${tableIndex + 1}: headers not recognized`);
    }
    for (const [rowIndex, row] of $(table).find("tbody tr").toArray().entries()) {
      const cells = $(row).children("td");
      if (!text(cells.eq(nameColumn).text())) continue;
      const balance = parseYen(text(cells.eq(balanceColumn).text()));
      if (balance === null) {
        throw new PageShapeError(`deposit table ${tableIndex + 1} row ${rowIndex + 1}: balance`);
      }
      assets.push({ category, balance, ...institutionOf(cells.eq(institutionColumn)) });
    }
  }

  const holdings: HoldingRow[] = [];
  const readHoldings = (
    selector: string,
    kind: HoldingRow["kind"],
    columns: typeof STOCK | typeof FUND,
  ) => {
    for (const [rowIndex, row] of $(`${selector} tbody tr`).toArray().entries()) {
      const cells = $(row).children("td");
      const name = text(cells.eq(columns.name).text());
      if (!name) continue;
      const value = parseYen(text(cells.eq(columns.value).text()));
      if (value === null) throw new PageShapeError(`${kind} row ${rowIndex + 1}: value`);
      holdings.push({
        kind,
        code: "code" in columns ? text(cells.eq(columns.code).text()) || null : null,
        name,
        value,
        gain: parseYen(text(cells.eq(columns.gain).text())),
        dailyChange: parseYen(text(cells.eq(columns.dailyChange).text())),
        ...institutionOf(cells.eq(columns.institution)),
      });
    }
  };
  readHoldings("table.table-eq", "株式", STOCK);
  readHoldings("table.table-mf", "投資信託", FUND);

  for (const holding of holdings) {
    assets.push({
      category: holding.kind === "株式" ? "株式(現物)" : "投資信託",
      accountMfId: holding.accountMfId,
      institution: holding.institution,
      balance: holding.value,
    });
  }
  return { assets, holdings };
}

const WITHDRAWAL_LABELS = ["引き落とし予定額：", "引き落とし予定額合計："];

// A card's /accounts/show page heads its next withdrawal with
// 引き落とし予定額. The date and an optional 「YYYY年M月分」 are read from the
// same section. Without a statement label, the statement is the month before
// the withdrawal.
export function parseCardWithdrawals(html: string): CardWithdrawal[] {
  const $ = load(html);
  const withdrawals: CardWithdrawal[] = [];
  for (const heading of $("h1.heading-small").toArray()) {
    const title = text($(heading).text()).normalize("NFKC");
    const label = WITHDRAWAL_LABELS.find((prefix) => title.startsWith(prefix.normalize("NFKC")));
    if (!label) continue;
    const amountText = title.slice(label.normalize("NFKC").length);
    const amount = parseYen(amountText);
    const section = text($(heading).parent().text()).normalize("NFKC");
    const dateMatch = /(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(section);
    if (amount === null || !dateMatch) continue;
    const [, year = "", monthText = "", day = ""] = dateMatch;
    const date = isoDate(year, monthText, day);
    if (!date) continue;
    const statement = /(\d{4})年(\d{1,2})月(?:利用)?分/.exec(section);
    withdrawals.push({
      statementMonth: statement
        ? `${statement[1]}-${(statement[2] ?? "").padStart(2, "0")}`
        : previousMonth(date),
      date,
      amount: Math.max(0, amount),
      confirmed: !section.includes("未確定"),
    });
  }
  return withdrawals;
}

const HISTORY_COLUMNS = { date: "日付", total: "合計", detail: "詳細" } as const;

// The first table.table-bordered on /bs/history lists a row per date, newest
// first: daily dates ("2026-12-03") for recent weeks, then month ends
// ("2013-11月末"). Its columns are 日付, 合計, one per asset category the user
// holds, and 詳細. The categories must add up to 合計.
export function parseAssetHistory(html: string): AssetHistoryRow[] {
  const $ = load(html);
  const table = $("table.table-bordered").first();
  if (table.length === 0) throw new PageShapeError("asset history table not found");
  const headers = table
    .find("thead th")
    .toArray()
    .map((th) => text($(th).text()));
  const dateColumn = headers.indexOf(HISTORY_COLUMNS.date);
  const totalColumn = headers.indexOf(HISTORY_COLUMNS.total);
  if (dateColumn < 0 || totalColumn < 0) {
    throw new PageShapeError("asset history: headers not recognized");
  }
  const categoryColumns = headers.flatMap((header, column) =>
    Object.values<string>(HISTORY_COLUMNS).includes(header) ? [] : [{ category: header, column }],
  );

  return table
    .find("tbody tr")
    .toArray()
    .map((row, index) => {
      const where = `asset history row ${index + 1}`;
      const cells = $(row).children("th, td");
      const date = historyDate(text(cells.eq(dateColumn).text()));
      if (!date) throw new PageShapeError(`${where}: date not readable`);
      const total = parseYen(text(cells.eq(totalColumn).text()));
      if (total === null) throw new PageShapeError(`${where}: total not readable`);
      const categories = categoryColumns.map(({ category, column }) => {
        const amount = parseYen(text(cells.eq(column).text()));
        if (amount === null) throw new PageShapeError(`${where}: ${category} not readable`);
        return { category, amount };
      });
      if (categories.reduce((sum, { amount }) => sum + amount, 0) !== total) {
        throw new PageShapeError(`${where}: categories do not add up to the total`);
      }
      return { date, categories };
    });
}

const LIABILITY_COLUMNS = {
  category: "種類",
  name: "名称・説明",
  amount: "残高",
  institution: "保有金融機関",
} as const;

// /bs/liability shows only the present. Its first table.table-bordered sums
// the liabilities by kind (label, amount, share); the one table-det under it
// lists each one. The detail rows must add up to the summary.
export function parseLiabilities(html: string): LiabilityRow[] {
  const $ = load(html);
  const summary = $("table.table-bordered").not(".table-det").first();
  const details = $("table.table-det");
  if (summary.length === 0) throw new PageShapeError("liability summary table not found");
  if (details.length !== 1) {
    throw new PageShapeError(`expected one liability detail table, found ${details.length}`);
  }
  const detail = details.first();

  const summaryTotal = summary
    .find("tr")
    .toArray()
    .filter((row) => $(row).children("td").length > 0)
    .reduce((total, row, index) => {
      const amount = parseYen(text($(row).children("th, td").eq(1).text()));
      if (amount === null) throw new PageShapeError(`liability summary row ${index + 1}: amount`);
      return total + amount;
    }, 0);

  const [header, ...rows] = detail.find("tr").toArray();
  const headers = $(header)
    .children("th, td")
    .toArray()
    .map((cell) => text($(cell).text()));
  const columns = {
    category: headers.indexOf(LIABILITY_COLUMNS.category),
    name: headers.indexOf(LIABILITY_COLUMNS.name),
    amount: headers.indexOf(LIABILITY_COLUMNS.amount),
    institution: headers.indexOf(LIABILITY_COLUMNS.institution),
  };
  if (Object.values(columns).some((column) => column < 0)) {
    throw new PageShapeError("liability detail: headers not recognized");
  }

  const liabilities = rows.map((row, index): LiabilityRow => {
    const where = `liability row ${index + 1}`;
    const cells = $(row).children("th, td");
    const cell = (column: number) => text(cells.eq(column).text());
    const amount = parseYen(cell(columns.amount));
    if (amount === null) throw new PageShapeError(`${where}: amount not readable`);
    const liability = {
      category: cell(columns.category),
      name: cell(columns.name),
      institution: cell(columns.institution),
      amount,
    };
    if (!liability.category || !liability.name || !liability.institution) {
      throw new PageShapeError(`${where}: a label is empty`);
    }
    return liability;
  });
  if (liabilities.reduce((total, { amount }) => total + amount, 0) !== summaryTotal) {
    throw new PageShapeError("liability details do not add up to the summary");
  }
  return liabilities;
}

// "2026-12-03" is that day; "2013-11月末" is the last day of 2013-11.
function historyDate(raw: string): string | null {
  const normalized = raw.normalize("NFKC");
  const day = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalized);
  if (day) return isoDate(day[1] ?? "", day[2] ?? "", day[3] ?? "");
  const monthEnd = /^(\d{4})-(\d{1,2})月末$/.exec(normalized);
  if (!monthEnd) return null;
  const [, year = "", month = ""] = monthEnd;
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return isoDate(year, month, String(lastDay));
}

// Integer yen from text such as "1,234円", "-1,234", "+¥1,234", "▲500" or
// "-50,000(振替)". Returns null when the text holds no amount ("-", "未定").
export function parseYen(raw: string): number | null {
  const compact = raw
    .normalize("NFKC")
    .replace(/\(振替\)/g, "")
    .replace(/[\s,円¥￥]/g, "");
  const match = /^([+\-−▲])?(\d+)$/.exec(compact);
  if (!match?.[2]) return null;
  const value = Number(match[2]);
  return match[1] && match[1] !== "+" ? -value : value;
}

function hasSign(raw: string): boolean {
  return /^[+\-−▲]/.test(raw.normalize("NFKC").replace(/[\s¥￥]/g, ""));
}

// An unsigned amount is income only when the cell's markup marks it so, the
// way hiroppy/mf-dashboard tells them apart.
function signBy(cellHtml: string, magnitude: number): number {
  return /plus|income|blue/.test(cellHtml) ? magnitude : -magnitude;
}

function institutionOf(cell: ReturnType<CheerioAPI>) {
  const link = cell.find("a").first();
  const mfId = ACCOUNT_PATH.exec(link.attr("href") ?? "")?.[1];
  return {
    accountMfId: mfId ? decodeURIComponent(mfId) : null,
    institution: text(link.length > 0 ? link.text() : cell.text()),
  };
}

// The h1 nearest before the table, at its own level or an ancestor's.
function sectionTitle($: CheerioAPI, table: Parameters<CheerioAPI>[0]): string {
  for (let node = $(table); node.length > 0 && !node.is("body"); node = node.parent()) {
    for (const sibling of node.prevAll().toArray()) {
      // The section's own name, not the 「合計：…円」 line under it.
      const headings = ($(sibling).is("h1") ? $(sibling) : $(sibling).find("h1"))
        .toArray()
        .map((heading) => text($(heading).text()))
        .filter((title) => title && !title.startsWith("合計"));
      const last = headings.at(-1);
      if (last) return last;
    }
  }
  return "";
}

function monthFromCsvHref(href: string | undefined): string | null {
  const year = /[?&]year=(\d{4})/.exec(href ?? "")?.[1];
  const month = Number(/[?&]month=(\d{1,2})/.exec(href ?? "")?.[1]);
  return year && month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, "0")}` : null;
}

function monthFromHeader(header: string): string | null {
  const match =
    /(\d{4})年(\d{1,2})月/.exec(header) ??
    /\d{4}\/\d{1,2}\/\d{1,2}\s*-\s*(\d{4})\/(\d{1,2})\/\d{1,2}/.exec(header);
  const month = Number(match?.[2]);
  return match?.[1] && month >= 1 && month <= 12
    ? `${match[1]}-${String(month).padStart(2, "0")}`
    : null;
}

type Period = { start: string; end: string };

function periodOf(header: string, month: string): Period {
  const range = /(\d{4})\/(\d{1,2})\/(\d{1,2})\s*-\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(header);
  if (range) {
    const start = isoDate(range[1] ?? "", range[2] ?? "", range[3] ?? "");
    const end = isoDate(range[4] ?? "", range[5] ?? "", range[6] ?? "");
    if (start && end && start <= end) return { start, end };
  }
  const [year = 0, monthNumber = 0] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, "0")}` };
}

// "11/25(水)" names no year. The period shown may span a new year, so take the
// year that puts the date inside it.
function resolveDate(raw: string, period: Period): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})/.exec(raw);
  if (!match) return null;
  for (const year of new Set([period.start.slice(0, 4), period.end.slice(0, 4)])) {
    const date = isoDate(year, match[1] ?? "", match[2] ?? "");
    if (date && period.start <= date && date <= period.end) return date;
  }
  return null;
}

function isoDate(year: string, month: string, day: string): string | null {
  const value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const instant = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(value) ? value : null;
}

function previousMonth(date: string): string {
  const [year = 0, month = 0] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

function text(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}
