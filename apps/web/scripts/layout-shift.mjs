// Loads each screen of the built client in Chromium with the API answers
// held back, lets them through, and fails when the page moves: a
// skeleton must hold the space its content takes. Each page loads twice in
// one browser profile, the second time as a return visit.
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

// A page whose skeleton cannot know a list's length before its first load
// is held to the limits on a return visit only.
const PAGES = [
  { name: "ホーム", path: "/", firstVisit: false },
  { name: "ホーム（安全ライン割れ）", path: "/", firstVisit: false, routes: fixtures.tight },
  { name: "収支", path: "/monthly?month=2026-11", firstVisit: false },
  { name: "明細", path: "/transactions?month=2026-11", firstVisit: true },
  { name: "投資", path: "/investments", firstVisit: true },
  { name: "バランスシート", path: "/balance-sheet", firstVisit: false },
  { name: "設定", path: "/settings", firstVisit: true },
];
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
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
try {
  for (const { name, path, firstVisit, routes } of PAGES) {
    for (const viewport of VIEWPORTS) {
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

      for (const visit of ["first", "return"]) {
        let release;
        held = new Promise((resolve) => (release = resolve));
        await page.goto(`${base}${path}`);
        await page.waitForTimeout(400);
        const before = await boxesOf(page);
        release();
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(500);
        const after = await boxesOf(page);
        const cls = await page.evaluate(() => window.layoutShift);
        const move = largestMove(before, after);
        const checked = visit === "return" || firstVisit;
        const ok = !checked || (cls <= MAX_CLS && move.px <= MAX_MOVE_PX);
        console.log(
          `${ok ? "ok  " : "FAIL"} ${name} ${viewport.width}px ${visit}: CLS ${cls.toFixed(4)}, moved ${move.px}px${checked ? "" : " (not checked)"}${move.px ? ` at ${move.box}` : ""}`,
        );
        if (!ok) failures.push(`${name} ${viewport.width}px ${visit}`);
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.join("\n")}`);
  process.exit(1);
}
