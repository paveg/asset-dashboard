import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  parseAccountList,
  parseAssetHistory,
  parseCardWithdrawals,
  parseCashFlowPage,
  parseLiabilities,
  parsePortfolio,
} from "../src/moneyforward/parse.ts";
import { skeleton, survivors } from "../scripts/skeleton.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/synthetic/${name}`, import.meta.url), "utf8");

// One fixed day, 2026-01-15 (木), in every date form, so that every date
// falls inside the period a cash flow page's header gives. Amounts default to
// 0 so that history and liability totals still add up.
const SAMPLES: Record<string, string> = {
  text: "x",
  yen: "0",
  int: "1",
  decimal: "1.5",
  time: "12:00",
  id: "id1",
  url: "/",
  attr: "",
  "date:y/m/d": "2026/01/15",
  "date:y-m-d": "2026-01-15",
  "date:y年m月d日": "2026年1月15日",
  "date:y年m月": "2026年1月",
  "date:m月d日": "1月15日",
  "date:y/m": "2026/01",
  "date:y-m": "2026-01",
  "date:m/d(w)": "01/15(木)",
  "date:m/d": "01/15",
  "date:yyyy": "2026",
  "date:m": "1",
  "date:d": "15",
};

function fill(html: string, overrides: Record<string, string> = {}): string {
  const samples = { ...SAMPLES, ...overrides };
  return html.replace(/\{\{([^{}]+)\}\}/g, (_, key: string) => {
    const sample = samples[key];
    if (sample === undefined) throw new Error(`no sample for {{${key}}}`);
    return sample;
  });
}

const refilled = (name: string, overrides?: Record<string, string>) =>
  fill(skeleton(fixture(name)), overrides);

// What each parser reads from a page's markup and fixed labels, leaving out
// the values a skeleton replaces.
const accountCategories = (html: string) => parseAccountList(html).map((a) => a.category);
const cashFlowShape = (html: string) =>
  parseCashFlowPage(html).transactions.map((row) => ({
    sign: Math.sign(row.amount),
    isTransfer: row.isTransfer,
    excluded: row.excluded,
    hasCounterpart: row.counterpartName !== null,
    major: row.categoryMajor,
    minor: row.categoryMinor,
  }));
const portfolioShape = (html: string) => {
  const { assets, holdings } = parsePortfolio(html);
  return { assets: assets.map((a) => a.category), holdings: holdings.map((h) => h.kind) };
};
const historyShape = (html: string) =>
  parseAssetHistory(html).map((row) => row.categories.map((c) => c.category));
const liabilityKinds = (html: string) => parseLiabilities(html).map((row) => row.category);
const withdrawalShape = (html: string) => parseCardWithdrawals(html).map((w) => w.confirmed);

describe("skeleton keeps what the parsers read", () => {
  it("home: the account list and its categories", () => {
    expect(accountCategories(refilled("home.html"))).toEqual(
      accountCategories(fixture("home.html")),
    );
  });

  it.each(["cash-flow-2026-11.html", "cash-flow-2026-01-custom-start.html"])(
    "%s: each row's direction, transfer markup and categories",
    (name) => {
      expect(cashFlowShape(refilled(name, { yen: "1,000" }))).toEqual(cashFlowShape(fixture(name)));
    },
  );

  it("portfolio: asset categories and holding kinds", () => {
    expect(portfolioShape(refilled("portfolio.html"))).toEqual(
      portfolioShape(fixture("portfolio.html")),
    );
  });

  it("history: rows and category columns", () => {
    expect(historyShape(refilled("history.html"))).toEqual(historyShape(fixture("history.html")));
  });

  it("liability: rows and their kinds", () => {
    expect(liabilityKinds(refilled("liability.html"))).toEqual(
      liabilityKinds(fixture("liability.html")),
    );
  });

  it("card detail: the withdrawal", () => {
    expect(withdrawalShape(refilled("card-detail.html"))).toEqual(
      withdrawalShape(fixture("card-detail.html")),
    );
  });
});

describe("skeleton keeps no data", () => {
  const secrets = {
    email: "taro.yamada@example.com",
    name: "山田太郎",
    accountNumber: "7654321",
    amount: "8,765,432円",
    csrf: "csrfTokenQ9Zx81",
    hrefId: "SecretAcct4242",
    json: "jsonSecret5150",
    title: "titleSecret",
    alt: "altSecret",
    data: "dataSecret",
    style: "styleSecret",
    query: "querySecret",
    fragment: "fragSecret",
    comment: "commentSecret",
    noscript: "noscriptSecret",
    template: "templateSecret",
    memo: "memoSecret",
    pageTitle: "pageTitleSecret",
    elementId: "user-SecretId",
    classId: "row-55667788",
    classHash: "XqCOMyQkZOTParS-qwAbCd",
    attrNameId: "data-gtm-vis-first-on-screen77665544_75",
    external: "https://bank.example.jp/login?u=hanako",
  };

  const planted = fixture("cash-flow-2026-11.html")
    .replace(
      "<body>",
      `<head>
        <title>${secrets.pageTitle} ${secrets.name}</title>
        <meta name="csrf-token" content="${secrets.csrf}">
        <script>window.user = {"email":"${secrets.email}","note":"${secrets.json}"};</script>
        <script type="application/json">{"secret":"${secrets.json}"}</script>
        <style>.x::after { content: "${secrets.style}" }</style>
      </head>
      <body>
        <!-- ${secrets.comment} -->
        <noscript>${secrets.noscript}</noscript>
        <iframe src="https://ads.example.com/?u=${secrets.email}"></iframe>
        <template><p>${secrets.template}</p></template>
        <form action="/accounts/edit/${secrets.hrefId}?token=${secrets.query}">
          <input type="hidden" name="authenticity_token" value="${secrets.csrf}">
          <input type="email" name="user[email]" value="${secrets.email}">
          <textarea name="memo">${secrets.memo}</textarea>
          <select name="account"><option value="${secrets.hrefId}">${secrets.name}</option></select>
        </form>
        <p id="${secrets.elementId}" class="date ${secrets.classId} ${secrets.classHash}" ${secrets.attrNameId}="1" title="${secrets.title}"
          data-user="${secrets.data}" style="color: red; --x: '${secrets.style}'"
          onclick="alert('${secrets.email}')">口座番号 ${secrets.accountNumber}</p>
        <p>${secrets.accountNumber}</p>
        <p>残高 ${secrets.amount}</p>
        <img src="/avatars/${secrets.hrefId}.png" alt="${secrets.alt}">
        <a href="/accounts/show/${secrets.hrefId}#${secrets.fragment}">${secrets.name}</a>
        <a href="${secrets.external}">${secrets.email}</a>`,
    )
    .replace("テストカフェ", `${secrets.name} ${secrets.email}`);

  const output = skeleton(planted);
  const digitsOnly = output.replace(/[,，\s]/g, "");

  it.each(Object.entries(secrets))("drops the planted %s", (_, needle) => {
    expect(output).not.toContain(needle);
  });

  const digitNeedles = Object.entries(secrets)
    .map(([key, needle]) => [key, needle.replace(/\D/g, "")] as const)
    .filter(([, digits]) => digits.length >= 4);

  it.each(digitNeedles)("drops the digits of the planted %s", (_, digits) => {
    expect(digitsOnly).not.toContain(digits);
  });

  it("still parses the planted page's rows", () => {
    const rows = parseCashFlowPage(fill(output)).transactions;
    expect(rows).toHaveLength(parseCashFlowPage(planted).transactions.length);
  });

  it("leaves no fixture name or number in any surviving text or attribute", () => {
    const names = [
      "card-detail.html",
      "cash-flow-2026-01-custom-start.html",
      "cash-flow-2026-11.html",
      "history.html",
      "home.html",
      "liability.html",
      "portfolio.html",
    ];
    for (const name of names) {
      const { texts, attributes } = survivors(skeleton(fixture(name)));
      for (const text of texts.keys()) expect(text).not.toMatch(/テスト|サンプル|\d/);
      for (const attribute of attributes.keys()) expect(attribute).not.toMatch(/テスト|\d{3}/);
    }
  });
});

const body = (html: string) => /<body>([\s\S]*)<\/body>/.exec(skeleton(html))?.[1] ?? "";

describe("skeleton keeps no data made of labels or markup", () => {
  // Each is a label, a run of labels or labels around a value, which a name,
  // a memo or a shop can be.
  it.each([
    "水木",
    "金土日",
    "金本",
    "日本円",
    "金",
    "キャンセル 12/25 メモ",
    "食費、日用品、交通費",
  ])("%s, as a whole text, becomes {{text}}", (data) => {
    expect(body(`<p>${data}</p>`)).toBe("<p>{{text}}</p>");
  });

  it("keeps a label, a label MoneyForward prints around a value, and values alone", () => {
    expect(body("<p>未設定</p><p>合計：-1,234円</p><p>2026/11/30</p><p>-1,234円</p>")).toBe(
      "<p>未設定</p><p>合計：-{{yen}}円</p><p>{{date:y/m/d}}</p><p>-{{yen}}円</p>",
    );
  });

  it.each(["a1b2c3d4e5f6g7h8", "account-ab12cd34ef56", "x9k2m4n8p1q3", "row-55667788"])(
    "drops the class hash %s",
    (hash) => {
      expect(body(`<div class="account ${hash} fc-day12">x</div>`)).toBe(
        '<div class="account {{id}} fc-day12">{{text}}</div>',
      );
    },
  );

  it.each(["AbCdEf_xyz", "taro.yamada@example.com", "user[Taro]"])("drops the name %s", (name) => {
    expect(body(`<input name="${name}"><input name="user_asset_det[value]">`)).toBe(
      '<input name="{{attr}}"><input name="user_asset_det[value]">',
    );
  });

  it("drops a span that counts rows or columns of data", () => {
    expect(body('<table><tr><td rowspan="17">x</td><td colspan="12">x</td></tr></table>')).toBe(
      '<table><tbody><tr><td rowspan="{{attr}}">{{text}}</td><td colspan="{{attr}}">{{text}}</td></tr></tbody></table>',
    );
  });

  it("drops attribute names and elements it does not know", () => {
    expect(body('<p data-yamada-taro="1" title="x">x</p><yamada-taro>x</yamada-taro>')).toBe(
      '<p title="{{attr}}">{{text}}</p>',
    );
  });

  it.each([
    "card-detail.html",
    "cash-flow-2026-11.html",
    "history.html",
    "home.html",
    "liability.html",
    "portfolio.html",
  ])("%s comes out the same when put through twice", (name) => {
    const once = skeleton(fixture(name));
    expect(skeleton(once)).toBe(once);
  });
});
