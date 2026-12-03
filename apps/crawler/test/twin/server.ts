import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  renderCard,
  renderCashFlow,
  renderHistory,
  renderHome,
  renderLiability,
  renderPortfolio,
  visibleAccounts,
} from "./pages.ts";
import type { Scenario, TwinState } from "./scenario.ts";

// A fake MoneyForward ME and ID service on two localhost ports, serving the
// pages of pages.ts and the login flow browser.ts drives. The login pages are
// hand-written: no skeleton holds them, so only the selectors and URLs
// browser.ts uses are modelled, not MoneyForward's markup.
//
// ID login: /sign_in (email) → /sign_in/password → /sign_in/two_factor_auth
// → /me. ME login: ME /sign_in → ID /oauth/authorize, which returns at once
// right after a password login and otherwise shows /account_selector → ME
// /auth/callback, which starts the ME session.

export type Twin = {
  me: string;
  id: string;
  state: TwinState;
  // What happened, in order: logins, group changes, cash flow moves.
  events: string[];
  setScenario(scenario: Scenario): void;
  // As when MoneyForward ends the ME session but the ID one lives on.
  expireMeSessions(): void;
  close(): Promise<void>;
};

const ME_COOKIE = "_moneybook_session";
const ID_COOKIE = "_mfid_session";
const PENDING_COOKIE = "_mfid_sign_in";

type Request = { method: string; url: URL; cookies: Map<string, string>; form: URLSearchParams };
type Reply = { status: number; html?: string; location?: string; cookie?: string };

const page = (title: string, body: string) =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

const setCookie = (name: string, value: string) => `${name}=${value}; Path=/; HttpOnly`;
const redirect = (location: string, cookie?: string): Reply => ({ status: 302, location, cookie });
const html = (body: string, status = 200): Reply => ({ status, html: body });

export async function startTwin(first: Scenario, initial: TwinState): Promise<Twin> {
  let scenario = first;
  const state = { ...initial };
  const events: string[] = [];
  const meSessions = new Set<string>();
  // An ID session made by a password login skips the account selector once.
  const idSessions = new Map<string, { fresh: boolean }>();
  // A login in progress: the email given, and whether the password matched.
  const pending = new Map<string, { email: string; passwordOk: boolean }>();
  const codes = new Set<string>();

  const meServer = createServer();
  const idServer = createServer();
  const [me, id] = await Promise.all([listen(meServer), listen(idServer)]);

  function idRoute({ method, url, cookies, form }: Request): Reply {
    const session = idSessions.get(cookies.get(ID_COOKIE) ?? "");
    const login = pending.get(cookies.get(PENDING_COOKIE) ?? "");
    const route = `${method} ${url.pathname}`;
    switch (route) {
      case "GET /sign_in":
        if (session) {
          events.push("id:session-reused");
          return redirect("/me");
        }
        return html(
          page(
            "ログイン",
            `<form method="post" action="/sign_in"><input type="email" name="mfid_user[email]"><button id="submitto" type="submit">ログインする</button></form>`,
          ),
        );
      case "POST /sign_in": {
        const key = randomUUID();
        pending.set(key, { email: form.get("mfid_user[email]") ?? "", passwordOk: false });
        events.push("id:email");
        return redirect("/sign_in/password", setCookie(PENDING_COOKIE, key));
      }
      case "GET /sign_in/password":
        return html(
          page(
            "パスワード",
            `<form method="post" action="/sign_in/password"><input type="password" name="mfid_user[password]"><button id="submitto" type="submit">Sign in</button></form>`,
          ),
        );
      case "POST /sign_in/password":
        events.push("id:password");
        if (
          !login ||
          login.email !== scenario.login.email ||
          form.get("mfid_user[password]") !== scenario.login.password
        ) {
          return html(page("ログイン", "<h1>メールアドレスまたはパスワードが違います</h1>"), 401);
        }
        login.passwordOk = true;
        return redirect("/sign_in/two_factor_auth");
      case "GET /sign_in/two_factor_auth":
        if (!login?.passwordOk) return redirect("/sign_in");
        return html(
          page(
            "二段階認証",
            `<h1>二段階認証</h1><form method="post" action="/sign_in/two_factor_auth"><input type="text" name="otp_attempt" autocomplete="one-time-code"><button id="submitto" type="submit">認証する</button></form>`,
          ),
        );
      case "POST /sign_in/two_factor_auth": {
        events.push("id:otp");
        if (!login?.passwordOk || form.get("otp_attempt") !== scenario.login.totp) {
          return redirect("/sign_in/two_factor_auth");
        }
        const key = randomUUID();
        idSessions.set(key, { fresh: true });
        return redirect("/me", setCookie(ID_COOKIE, key));
      }
      case "GET /me":
        return session ? html(page("アカウント", "<h1>アカウント</h1>")) : redirect("/sign_in");
      case "GET /oauth/authorize": {
        const back = url.searchParams.get("redirect_uri") ?? "";
        if (!session) return redirect("/sign_in");
        if (session.fresh) {
          session.fresh = false;
          return redirect(withCode(back));
        }
        return redirect(`/account_selector?redirect_uri=${encodeURIComponent(back)}`);
      }
      case "GET /account_selector": {
        if (!session) return redirect("/sign_in");
        events.push("id:account-selector");
        const back = escapeHtml(url.searchParams.get("redirect_uri") ?? "");
        return html(
          page(
            "アカウント選択",
            `<form method="post" action="/account_selector"><input type="hidden" name="redirect_uri" value="${back}"><button type="submit">${escapeHtml(scenario.login.email)}</button></form><a href="/sign_in"><button type="button">別のアカウントでログイン</button></a>`,
          ),
        );
      }
      case "POST /account_selector":
        if (!session) return redirect("/sign_in");
        return redirect(withCode(form.get("redirect_uri") ?? ""));
      default:
        return html(page("Not Found", ""), 404);
    }
  }

  function withCode(back: string): string {
    const code = randomUUID();
    codes.add(code);
    const target = new URL(back);
    if (target.origin !== me) throw new Error(`twin: redirect to ${target.origin}`);
    target.searchParams.set("code", code);
    return target.href;
  }

  function meRoute({ method, url, cookies, form }: Request): Reply {
    const route = `${method} ${url.pathname}`;
    if (route === "GET /sign_in") {
      return redirect(
        `${id}/oauth/authorize?redirect_uri=${encodeURIComponent(`${me}/auth/callback`)}`,
      );
    }
    if (route === "GET /auth/callback") {
      const code = url.searchParams.get("code") ?? "";
      if (!codes.delete(code)) return redirect("/sign_in");
      const key = randomUUID();
      meSessions.add(key);
      events.push("me:session");
      return redirect("/", setCookie(ME_COOKIE, key));
    }
    if (!meSessions.has(cookies.get(ME_COOKIE) ?? "")) return redirect("/sign_in");

    const card = /^\/accounts\/show\/([^/]+)$/.exec(url.pathname);
    if (method === "GET" && card) {
      const account = visibleAccounts(scenario, state).find(
        (candidate) =>
          candidate.id === decodeURIComponent(card[1] ?? "") && candidate.category === "カード",
      );
      return account ? html(renderCard(scenario, account)) : html(page("Not Found", ""), 404);
    }
    switch (route) {
      case "GET /":
      case "GET /accounts":
        return html(renderHome(scenario, state));
      case "POST /group":
        state.group = form.get("group_id_hash") ?? "0";
        events.push(`me:group=${state.group}`);
        return redirect("/");
      case "GET /cf":
        return html(renderCashFlow(scenario, state, state.cashFlowMonth));
      case "GET /cf/fetch": {
        const move = url.searchParams.get("move") ?? "";
        state.cashFlowMonth = movedMonth(state.cashFlowMonth, move, scenario.today);
        events.push(`me:cf-${move}=${state.cashFlowMonth}`);
        return html(renderCashFlow(scenario, state, state.cashFlowMonth, false));
      }
      case "GET /bs/portfolio":
        return html(renderPortfolio(scenario, state));
      case "GET /bs/history":
        return html(renderHistory(scenario));
      case "GET /bs/liability":
        return html(renderLiability(scenario));
      default:
        return html(page("Not Found", ""), 404);
    }
  }

  serve(meServer, meRoute);
  serve(idServer, idRoute);

  return {
    me,
    id,
    state,
    events,
    setScenario(next) {
      scenario = next;
    },
    expireMeSessions() {
      meSessions.clear();
    },
    async close() {
      for (const server of [meServer, idServer]) server.closeAllConnections();
      await Promise.all([meServer, idServer].map(close));
    },
  };
}

function movedMonth(month: string, move: string, today: string): string {
  if (move === "today") return today.slice(0, 7);
  const [year = 0, monthNumber = 0] = month.split("-").map(Number);
  const step = move === "prev" ? -1 : move === "next" ? 1 : 0;
  return new Date(Date.UTC(year, monthNumber - 1 + step, 1)).toISOString().slice(0, 7);
}

function serve(server: Server, route: (request: Request) => Reply): void {
  server.on("request", (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const reply = (() => {
        try {
          return route({
            method: incoming.method ?? "GET",
            url: new URL(incoming.url ?? "/", "http://localhost"),
            cookies: parseCookies(incoming.headers.cookie ?? ""),
            form: new URLSearchParams(Buffer.concat(chunks).toString("utf8")),
          });
        } catch (error) {
          // A scenario the pages cannot show fails the request loudly.
          console.error(error);
          return { status: 500, html: String(error) };
        }
      })();
      const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8" };
      if (reply.location) headers.Location = reply.location;
      if (reply.cookie) headers["Set-Cookie"] = reply.cookie;
      outgoing.writeHead(reply.status, headers).end(reply.html ?? "");
    });
  });
}

function parseCookies(header: string): Map<string, string> {
  return new Map(
    header
      .split(";")
      .map((part) => part.trim().split("="))
      .flatMap(([name, value]) => (name && value !== undefined ? [[name, value] as const] : [])),
  );
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("twin: no port");
  return `http://localhost:${address.port}`;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
