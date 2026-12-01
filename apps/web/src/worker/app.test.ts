import { env } from "cloudflare:workers";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { describe, expect, it } from "vitest";
import { createApp, type Bindings } from "./app.ts";

const issuer = "https://team.cloudflareaccess.com";
const audience = "money-daemon-aud";
const ingestClientId = "ingest.access";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const { privateKey: strangerKey } = await generateKeyPair("RS256");
const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1" }] });
const app = createApp(() => jwks);

const bindings: Bindings = {
  DB: env.DB,
  ASSETS: env.ASSETS,
  ACCESS_TEAM_DOMAIN: issuer,
  ACCESS_AUD: audience,
  INGEST_SERVICE_TOKEN_CLIENT_ID: ingestClientId,
};

const userClaims = { email: "me@example.com" };
const ingestClaims = { common_name: ingestClientId };

function sign(
  claims: JWTPayload,
  options: { issuer?: string; audience?: string; expiresAt?: number; key?: CryptoKey } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? audience)
    .setIssuedAt()
    .setExpirationTime(options.expiresAt ?? "5m")
    .sign(options.key ?? privateKey);
}

async function send(
  path: string,
  init: { token?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {},
  env: Bindings = bindings,
) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Cf-Access-Jwt-Assertion", init.token);
  return app.request(
    new URL(path, "https://money-daemon.example.workers.dev"),
    {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    },
    env,
  );
}

const scrapeResult = {
  fetchedAt: "2026-12-01T00:00:00Z",
  accounts: [{ externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" }],
  transactions: [
    {
      externalId: "salary",
      accountExternalId: "bank",
      date: "2026-11-25",
      amount: 300_000,
      categoryMajor: "収入",
      categoryMinor: "給与",
      description: "salary",
      isTransfer: false,
    },
  ],
  snapshots: [],
  holdings: [],
  holdingSnapshots: [],
  cardWithdrawals: [],
};

describe("reads", () => {
  it("serves the monthly summary to a user", async () => {
    const response = await send("/api/summary?month=2026-11", { token: await sign(userClaims) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ month: "2026-11" });
  });

  it("serves the SPA to a user", async () => {
    const response = await send("/", { token: await sign(userClaims) });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<div id=\"root\">");
  });

  it("rejects a malformed month with 400", async () => {
    const response = await send("/api/summary?month=bad", { token: await sign(userClaims) });
    expect(response.status).toBe(400);
  });

  it("forbids a service token from reading", async () => {
    const response = await send("/api/assets", { token: await sign(ingestClaims) });
    expect(response.status).toBe(403);
  });
});

describe("ingest", () => {
  it("saves a scrape result sent with the ingest service token", async () => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: scrapeResult,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accounts: 1,
      transactions: 1,
      snapshots: 0,
      holdings: 0,
      holdingSnapshots: 0,
      cardWithdrawals: 0,
    });

    const summary = await send("/api/summary?month=2026-11", { token: await sign(userClaims) });
    expect(await summary.json()).toMatchObject({ income: 300_000 });
  });

  it.each([
    ["a user", userClaims],
    ["another service token", { common_name: "other.access" }],
  ])("forbids %s with 403", async (_, claims) => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(claims),
      body: scrapeResult,
    });
    expect(response.status).toBe(403);
  });

  it("rejects an invalid scrape result with 400", async () => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: { ...scrapeResult, accounts: [] },
    });
    expect(response.status).toBe(400);
  });
});

describe("authentication", () => {
  it.each([
    ["no JWT", async () => undefined],
    ["a JWT for another audience", () => sign(userClaims, { audience: "other" })],
    ["a JWT from another issuer", () => sign(userClaims, { issuer: "https://evil.cloudflareaccess.com" })],
    ["an expired JWT", () => sign(userClaims, { expiresAt: Math.floor(Date.now() / 1000) - 60 })],
    ["a JWT signed by an unknown key", () => sign(userClaims, { key: strangerKey })],
  ])("rejects %s with 401 on every route", async (_, token) => {
    for (const path of ["/", "/api/summary?month=2026-11", "/api/assets"]) {
      expect((await send(path, { token: await token() })).status).toBe(401);
    }
  });
});

describe("local dev bypass", () => {
  const bypass: Bindings = { ...bindings, ACCESS_DEV_BYPASS: "true" };

  it("injects a user on localhost and the ingest service on request", async () => {
    expect((await send("http://localhost:8787/api/assets", {}, bypass)).status).toBe(200);
    const ingest = await send(
      "http://localhost:8787/api/ingest",
      { method: "POST", body: scrapeResult, headers: { "X-Dev-Identity": "service" } },
      bypass,
    );
    expect(ingest.status).toBe(200);
  });

  it("does not apply to other hosts", async () => {
    expect((await send("/api/assets", {}, bypass)).status).toBe(401);
  });
});
