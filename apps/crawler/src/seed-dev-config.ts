import * as v from "valibot";

// Writes the forecast config that goes with the fixture to a local wrangler
// dev started with ACCESS_DEV_BYPASS=true. It calls the config routes as the
// dev user, so they stay the only writer of the config tables. Running it
// again replaces the flows instead of adding copies.

const env = v.parse(v.object({ ASSET_DASHBOARD_URL: v.pipe(v.string(), v.url()) }), process.env);
const baseUrl = new URL(env.ASSET_DASHBOARD_URL);
if (baseUrl.hostname !== "localhost" && baseUrl.hostname !== "127.0.0.1") {
  throw new Error(
    "seed-dev-config only writes to a local wrangler dev, not to ASSET_DASHBOARD_URL",
  );
}

// Both fixture cards close at the month end and withdraw the next month.
const cardSettlements = [
  {
    card: "fixture-card",
    bankExternalId: "fixture-bank",
    billing: { closingDay: 31, withdrawalDay: 10, withdrawalMonthOffset: 1 },
  },
  {
    card: "fixture-card-b",
    bankExternalId: "fixture-bank-b",
    billing: { closingDay: 31, withdrawalDay: 27, withdrawalMonthOffset: 1 },
  },
];

const recurringFlows = [
  {
    accountExternalId: "fixture-bank",
    dayOfMonth: 25,
    amount: 320_000,
    description: "給与 サンプル株式会社",
  },
  {
    accountExternalId: "fixture-bank",
    dayOfMonth: 26,
    amount: -50_000,
    description: "サンプル証券へ積立",
  },
  { accountExternalId: "fixture-bank", dayOfMonth: 27, amount: -95_000, description: "家賃" },
  {
    accountExternalId: "fixture-bank-b",
    dayOfMonth: 15,
    amount: -12_400,
    description: "電気・ガス",
  },
  { accountExternalId: "fixture-bank-b", dayOfMonth: 31, amount: -4_980, description: "携帯電話" },
];

const manualFlows = [
  {
    accountExternalId: "fixture-bank-b",
    date: "2026-12-18",
    amount: -42_000,
    description: "年末の帰省",
  },
];

const balanceFloors = [
  { scope: "total", floor: 300_000 },
  { scope: "account", accountExternalId: "fixture-bank", floor: 100_000 },
  { scope: "account", accountExternalId: "fixture-bank-b", floor: 100_000 },
];

const idsSchema = v.array(v.object({ id: v.number() }));

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${await response.text()}`);
  }
  return response.status === 204 ? null : response.json();
}

for (const { card, ...settlement } of cardSettlements) {
  await call("PUT", `/api/card-settlements/${card}`, settlement);
}
for (const [path, flows] of [
  ["/api/recurring-flows", recurringFlows],
  ["/api/manual-flows", manualFlows],
] as const) {
  for (const { id } of v.parse(idsSchema, await call("GET", path))) {
    await call("DELETE", `${path}/${id}`);
  }
  for (const flow of flows) await call("POST", path, flow);
}
for (const floor of balanceFloors) await call("PUT", "/api/balance-floors", floor);

console.log(
  JSON.stringify({
    event: "seeded",
    cardSettlements: cardSettlements.length,
    recurringFlows: recurringFlows.length,
    manualFlows: manualFlows.length,
    balanceFloors: balanceFloors.length,
  }),
);
