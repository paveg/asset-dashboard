// Loads each screen of the built client in Chromium with the API answers
// held back, lets them through, and fails when the page moves: a
// skeleton must hold the space its content takes. Each page loads twice in
// one browser profile, the second time as a return visit. Then it does what
// a reader does on a few screens, and fails when the screen moves under
// them, hides text with no other way to read it, or says two different
// things.
//
//   pnpm --filter ./apps/web build && pnpm --filter ./apps/web layout-shift
//
// Every /api request is answered from test/layout/fixtures.json, and no
// other host resolves.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = process.env.DIST ?? join(root, "dist");
const fixtures = JSON.parse(await readFile(join(root, "test/layout/fixtures.json"), "utf8"));

// A largest-shift score under this reads as no shift; the box limit allows
// for rounding of fractional line heights.
const MAX_CLS = 0.01;
const MAX_MOVE_PX = 2;

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 900 },
];
const ALL = VIEWPORTS.map((viewport) => viewport.width);

// A first visit is held to the limits at the widths listed. A skeleton
// cannot know a list's length before the first load: Home lists its 予定
// from lg up, says each fall below a floor in a line of its own, and on a
// phone wraps long flow names in the chart's readout as the fonts fall. A
// return visit holds the height they took.
const PAGES = [
  { name: "ホーム", path: "/", firstVisit: [390, 768] },
  { name: "ホーム（安全ライン割れ）", path: "/", firstVisit: [], routes: fixtures.tight },
  { name: "収支", path: "/monthly?month=2026-11", firstVisit: ALL },
  { name: "明細", path: "/transactions?month=2026-11", firstVisit: ALL },
  { name: "投資", path: "/investments", firstVisit: ALL },
  { name: "バランスシート", path: "/balance-sheet", firstVisit: ALL },
  { name: "設定", path: "/settings", firstVisit: ALL },
];

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const file = extname(path) ? join(dist, path) : join(dist, "index.html");
  try {
    const body = await readFile(file);
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "localhost", resolve));
const base = `http://localhost:${server.address().port}`;

// The top and height of main's children and grandchildren, by position,
// and whether each is the last of its siblings.
const boxesOf = (page) =>
  page.evaluate(() => {
    const boxes = {};
    const walk = (element, path, depth) => {
      const shown = [...element.children].filter((child) => {
        const rect = child.getBoundingClientRect();
        return rect.width > 0 || rect.height > 0;
      });
      shown.forEach((child, index) => {
        const rect = child.getBoundingClientRect();
        boxes[`${path}/${index}`] = [
          Math.round(rect.top + scrollY),
          Math.round(rect.height),
          index === shown.length - 1,
        ];
        if (depth === 0) walk(child, `${path}/${index}`, 1);
      });
    };
    const main = document.querySelector("main");
    if (main) walk(main, "main", 0);
    return boxes;
  });

// How far any box moved, or changed height with a sibling after it. The
// last box of its parent may change height within its parent, whose own
// height is checked, and the page's last box may grow, as nothing sits
// below it.
function largestMove(before, after) {
  const last = Object.keys(before).find((key) => key.split("/").length === 2 && before[key][2]);
  let worst = { px: 0, box: "" };
  for (const key of Object.keys(before)) {
    if (!after[key] || key === last || key.startsWith(`${last}/`)) continue;
    const px = Math.max(
      Math.abs(after[key][0] - before[key][0]),
      before[key][2] ? 0 : Math.abs(after[key][1] - before[key][1]),
    );
    if (px > worst.px)
      worst = { px, box: `${key} ${before[key].slice(0, 2)} → ${after[key].slice(0, 2)}` };
  }
  return worst;
}

const browser = await chromium.launch({
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"],
});
const failures = [];

// A page in a fresh profile whose /api answers wait for `release`.
async function openPage(name, viewport, routes) {
  const context = await browser.newContext({
    viewport,
    hasTouch: viewport.width < 500,
    isMobile: viewport.width < 500,
  });
  const page = await context.newPage();
  await page.clock.install({ time: new Date("2026-12-09T15:30:00Z") });
  await page.clock.resume();
  await page.addInitScript(() => {
    window.layoutShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.layoutShift += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  let held = Promise.resolve();
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname + url.search;
    const body = routes?.[key] ?? fixtures.routes[key];
    await held;
    if (body === undefined) failures.push(`${name}: no fixture for ${key}`);
    await route.fulfill(
      body === undefined ? { status: 404, json: { error: "no fixture" } } : { json: body },
    );
  });
  page.on("pageerror", (error) => failures.push(`${name}: ${error.message}`));
  // Loads `path` with the answers held, then lets them through, and gives
  // how far the page moved.
  const heldVisit = async (path) => {
    let release;
    held = new Promise((resolve) => (release = resolve));
    await page.evaluate(() => (window.layoutShift = 0)).catch(() => {});
    await page.goto(`${base}${path}`);
    await page.waitForTimeout(400);
    const before = await boxesOf(page);
    release();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    const after = await boxesOf(page);
    const cls = await page.evaluate(() => window.layoutShift);
    return { cls, move: largestMove(before, after) };
  };
  return { context, page, heldVisit };
}

function report(label, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

// The forecast with `extra` flows added to one bank and the total, each
// projection walked again as the domain walks it: by date, a day's
// outflows before its inflows.
function withFlows(forecast, accountExternalId, extra) {
  const walk = (projection) => {
    const events = [...projection.events, ...extra].toSorted(
      (a, b) => a.date.localeCompare(b.date) || a.amount - b.amount,
    );
    let balance = projection.startBalance;
    let minBalance = balance;
    let minDate = projection.effectiveFrom;
    let floorBreachDate = balance < projection.floor ? projection.effectiveFrom : null;
    const walked = events.map((event) => {
      balance += event.amount;
      if (balance < minBalance) [minBalance, minDate] = [balance, event.date];
      if (floorBreachDate === null && balance < projection.floor) floorBreachDate = event.date;
      return { ...event, balanceAfter: balance };
    });
    const endBalance = balance;
    return { ...projection, events: walked, endBalance, minBalance, minDate, floorBreachDate };
  };
  return {
    ...forecast,
    total: walk(forecast.total),
    banks: forecast.banks.map((bank) =>
      bank.account.externalId === accountExternalId ? walk(bank) : bank,
    ),
  };
}

const manual = (id, date, amount, description) => ({
  kind: "manual",
  manualFlowId: id,
  accountExternalId: "bank-a",
  date,
  amount,
  description,
});

// Five flows on 12/15, and rent paid before the salary on 12/25, which
// takes the balance to its lowest within the day.
const busyForecast = withFlows(fixtures.routes["/api/cash-forecast"], "bank-a", [
  manual(901, "2026-12-15", -1000, "書籍"),
  manual(902, "2026-12-15", -1200, "ネットフリックス スタンダードプラン 月額料金"),
  manual(903, "2026-12-15", -1500, "ジム"),
  manual(904, "2026-12-15", -2000, "クラウドストレージ 年額プランの月割り分"),
  manual(905, "2026-12-25", -1_000_000, "家賃"),
  manual(906, "2026-12-25", 1_300_000, "賞与"),
]);

// The texts inside `locator` that overflow a box that clips them.
const clippedIn = (locator) =>
  locator.evaluateAll((roots) => {
    const clipped = [];
    for (const box of roots) {
      for (const element of [box, ...box.querySelectorAll("*")]) {
        const style = getComputedStyle(element);
        if (style.visibility === "hidden" || !element.textContent.trim()) continue;
        if (!["hidden", "clip"].includes(style.overflowX)) continue;
        if (element.scrollWidth > element.clientWidth + 1) {
          clipped.push(element.textContent.trim().slice(0, 30));
        }
      }
    }
    return clipped;
  });

const cash = 'main section[aria-label="現金"]';
const plot = `${cash} .cursor-crosshair`;
// The readout right above the plot; innerText leaves out the hidden days.
const readout = `${cash} :has(+ .cursor-crosshair)`;
const readoutText = (page) => page.locator(readout).innerText();

const separateMinima = structuredClone(fixtures.routes["/api/cash-forecast"]);
separateMinima.total.floor = 180_000;
separateMinima.banks.find((bank) => bank.account.externalId === "bank-b").floor = 280_000;

const INTERACTIONS = [
  {
    name: "ホーム: B銀行の不足と全口座合計の余裕額を区別できる",
    viewport: VIEWPORTS[0],
    routes: {
      "/api/cash-forecast": withFlows(separateMinima, "bank-b", [
        { ...manual(907, "2026-12-28", -50_000, "家賃"), accountExternalId: "bank-b" },
      ]),
    },
    run: async ({ page, heldVisit }) => {
      const { cls, move } = await heldVisit("/");
      const card = page.locator(cash);
      await card.getByRole("tab", { name: "B銀行" }).tap();
      const chart = await readoutText(page);
      const summary = card.locator("p").filter({ hasText: "全口座合計" });
      const text = await summary.innerText();
      const fits = await summary.evaluate((el) => {
        const style = getComputedStyle(el);
        const height = el.clientHeight - parseFloat(style.paddingTop);
        return el.scrollWidth <= el.clientWidth && height === 2 * parseFloat(style.lineHeight);
      });
      const ok =
        cls <= MAX_CLS &&
        fits &&
        chart.includes("12/28") &&
        chart.includes("¥250,000") &&
        (await card.innerText()).includes("安全ライン ¥280,000 を下回ります") &&
        text.includes("全口座合計の最低残高日 2026/12/15\n余裕額 ¥883,000");
      return [
        ok,
        `CLS ${cls.toFixed(4)}, moved ${move.px}px, ${JSON.stringify(chart)}, ${JSON.stringify(text)}`,
      ];
    },
  },
  {
    name: "ホーム: 予定を開いてから再訪",
    viewport: VIEWPORTS[0],
    run: async ({ page, heldVisit }) => {
      await heldVisit("/");
      await page.getByRole("button", { name: /予定/ }).click();
      await page.waitForTimeout(800);
      const { cls, move } = await heldVisit("/");
      const ok = cls <= MAX_CLS && move.px <= MAX_MOVE_PX;
      return [ok, `CLS ${cls.toFixed(4)}, moved ${move.px}px ${move.box}`];
    },
  },
  {
    name: "ホーム: 最低残高と休止中のグラフが同じ日と額",
    viewport: VIEWPORTS[0],
    routes: { "/api/cash-forecast": busyForecast },
    run: async ({ page, heldVisit }) => {
      await heldVisit("/");
      const headline = await page.locator(`${cash} .text-\\[34px\\]`).first().innerText();
      const chart = await readoutText(page);
      const ok = chart.includes("最低") && chart.includes(headline);
      return [ok, `headline ${headline}, chart ${JSON.stringify(chart)}`];
    },
  },
  {
    name: "ホーム: 日ごとの予定をすべて読める、グラフは動かない",
    viewport: VIEWPORTS[0],
    routes: { "/api/cash-forecast": busyForecast },
    run: async ({ page, heldVisit }) => {
      await heldVisit("/");
      const slider = page.locator(`${plot} input[type=range]`);
      await slider.focus();
      await page.keyboard.press("Home");
      const top = async () => (await page.locator(plot).boundingBox()).y;
      const start = await top();
      const max = Number(await slider.getAttribute("max"));
      const problems = [];
      for (let index = 0; index <= max; index++) {
        const flows = busyForecast.total.events.filter((event) => event.date === dateAt(index));
        const text = await readoutText(page);
        const toggle = page.locator(readout).getByRole("button");
        const folded = (await toggle.count()) > 0;
        const missing = flows.filter((flow) => !folded && !text.includes(flow.description));
        if (missing.length > 0) problems.push(`${dateAt(index)} hides ${missing[0].description}`);
        const clipped = await clippedIn(page.locator(readout));
        if (clipped.length > 0) problems.push(`${dateAt(index)} clips ${clipped[0]}`);
        const moved = Math.abs((await top()) - start);
        if (moved > MAX_MOVE_PX) problems.push(`${dateAt(index)} moves the plot ${moved}px`);
        if (folded) {
          await toggle.click();
          const popup = await page.locator("[role=dialog]").innerText();
          const unlisted = flows.filter((flow) => !popup.includes(flow.description));
          if (unlisted.length > 0)
            problems.push(`${dateAt(index)} folds away ${unlisted[0].description}`);
          await page.keyboard.press("Escape");
          await slider.focus();
        }
        await page.keyboard.press("ArrowRight");
      }
      return [problems.length === 0, problems.slice(0, 3).join("; ")];
    },
  },
  {
    name: "ホーム: 口座を切り替えても選んだ日がずれない",
    viewport: VIEWPORTS[0],
    routes: { "/api/cash-forecast": laterTotal(fixtures.routes["/api/cash-forecast"]) },
    run: async ({ page, heldVisit }) => {
      await heldVisit("/");
      const card = page.locator(cash);
      await card.getByRole("tab", { name: "A銀行" }).tap();
      const box = await page.locator(plot).boundingBox();
      await page.touchscreen.tap(box.x + box.width - 2, box.y + box.height / 2);
      await card.getByRole("tab", { name: "合計" }).tap();
      await page.waitForTimeout(200);
      const slider = page.locator(`${plot} input[type=range]`);
      const said = (await slider.getAttribute("aria-valuetext")) ?? "";
      const shown = await readoutText(page);
      const crosshair = await page
        .locator(`${plot} svg line.stroke-ink`)
        .evaluateAll((lines) => lines.map((line) => Number(line.getAttribute("x1"))));
      const ok =
        shown.startsWith(said.split(" ")[0]) && crosshair.every((x) => x >= 0 && x <= box.width);
      return [
        ok,
        `slider ${JSON.stringify(said.split(" ")[0])}, readout ${JSON.stringify(shown.split("\n")[0])}, crosshair ${crosshair}`,
      ];
    },
  },
  {
    name: "投資: 電話でも取得額と構成比を読める",
    viewport: VIEWPORTS[0],
    run: async ({ page, heldVisit }) => {
      await heldVisit("/investments");
      const rows = await page
        .locator('main section[aria-label="保有銘柄"] li')
        .evaluateAll((items) =>
          items.filter((item) => item.offsetParent).map((item) => item.innerText),
        );
      const short = rows.filter((row) => !row.includes("取得額") || !row.includes("構成比"));
      return [
        rows.length > 0 && short.length === 0,
        `${rows.length} rows, ${short.length} without 取得額・構成比`,
      ];
    },
  },
  {
    name: "明細: 開いた行は長い内容も全文",
    viewport: VIEWPORTS[0],
    routes: { "/api/transactions?month=2026-11&includeExcluded=true": longDescriptions() },
    run: async ({ page, heldVisit }) => {
      await heldVisit("/transactions?month=2026-11");
      const row = page.locator('main section[aria-label="明細"] li', { hasText: "ＡＭＡＺＯＮ" });
      await row.getByRole("button").first().click();
      const clipped = await clippedIn(row);
      return [clipped.length === 0, clipped.length ? `clips ${clipped.join(", ")}` : ""];
    },
  },
];

// The date `index` days after the forecast's first.
function dateAt(index) {
  const date = new Date(`${busyForecast.total.effectiveFrom}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + index);
  return date.toISOString().slice(0, 10);
}

function late(projection) {
  return {
    ...projection,
    effectiveFrom: "2026-12-12",
    events: projection.events.filter((event) => event.date >= "2026-12-12"),
  };
}

// The forecast with B銀行's balance read on 12/12, so B and the total start
// two days after A銀行.
function laterTotal(forecast) {
  return {
    ...forecast,
    total: late(forecast.total),
    banks: forecast.banks.map((bank) =>
      bank.account.institution === "B銀行" ? { ...late(bank), balanceDate: "2026-12-12" } : bank,
    ),
  };
}

// The month's 明細 with its first shown row's description, category and
// account running long with nowhere to break.
function longDescriptions() {
  const list = fixtures.routes["/api/transactions?month=2026-11&includeExcluded=true"];
  const shown = list.transactions.findIndex((row) => !row.excluded);
  const long = "ＡＭＡＺＯＮ．ＣＯ．ＪＰマーケットプレイスＡＭＡＺＯＮ．ＣＯ．ＪＰ";
  return {
    ...list,
    transactions: list.transactions.map((row, index) =>
      index === shown
        ? {
            ...row,
            description: long,
            categoryMinor: "ローン返済（固定金利特約期間）",
            account: { ...row.account, name: `${row.account.name}ＢＩＧＢＡＮＫＤＩＲＥＣＴ` },
          }
        : row,
    ),
  };
}

try {
  for (const { name, path, firstVisit, routes } of PAGES) {
    for (const viewport of VIEWPORTS) {
      const { context, heldVisit } = await openPage(name, viewport, routes);
      for (const visit of ["first", "return"]) {
        const { cls, move } = await heldVisit(path);
        const checked = visit === "return" || firstVisit.includes(viewport.width);
        const ok = !checked || (cls <= MAX_CLS && move.px <= MAX_MOVE_PX);
        console.log(
          `${ok ? "ok  " : "FAIL"} ${name} ${viewport.width}px ${visit}: CLS ${cls.toFixed(4)}, moved ${move.px}px${checked ? "" : " (not checked)"}${move.px ? ` at ${move.box}` : ""}`,
        );
        if (!ok) failures.push(`${name} ${viewport.width}px ${visit}`);
      }
      await context.close();
    }
  }
  for (const { name, viewport, routes, run } of INTERACTIONS) {
    const opened = await openPage(name, viewport, routes);
    const [ok, detail] = await run(opened).catch((error) => [false, error.message.split("\n")[0]]);
    report(`${name} ${viewport.width}px`, ok, detail);
    await opened.context.close();
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.join("\n")}`);
  process.exit(1);
}
