import { ChartLine, House, List, ReceiptJapaneseYen, Scale, Settings } from "lucide-react";
import { useSyncExternalStore } from "react";

// The Worker answers every path outside /api with the SPA, so these paths
// load directly as well as through navigate().
export const ROUTES = [
  { page: "home", path: "/", label: "ホーム", icon: House },
  { page: "monthly", path: "/monthly", label: "収支", icon: ReceiptJapaneseYen },
  { page: "transactions", path: "/transactions", label: "明細", icon: List },
  { page: "investments", path: "/investments", label: "投資", icon: ChartLine },
  { page: "balance-sheet", path: "/balance-sheet", label: "バランスシート", icon: Scale },
  { page: "settings", path: "/settings", label: "設定", icon: Settings },
] as const;

export type Route = (typeof ROUTES)[number];

// A route's path, optionally with a query: "/monthly?month=2026-10".
export type Href = Route["path"] | `${Route["path"]}?${string}`;

const NAVIGATE_EVENT = "asset-dashboard:navigate";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

// "/monthly/" and "/monthly" are one page.
export function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

// An unknown path shows the home screen.
export function routeOf(pathname: string): Route {
  const path = normalizePath(pathname);
  return ROUTES.find((route) => route.path === path) ?? ROUTES[0];
}

export function useRoute(): Route {
  return routeOf(useSyncExternalStore(subscribe, () => window.location.pathname));
}

// The whole query of the address bar, "?" included, or "" without one.
export function useSearch(): string {
  return useSyncExternalStore(subscribe, () => window.location.search);
}

export function useQueryParam(name: string): string | null {
  return useSyncExternalStore(subscribe, () =>
    new URLSearchParams(window.location.search).get(name),
  );
}

// Drops a trailing slash from the address bar on load, keeping the query.
export function normalizeLocation() {
  const { pathname, search, hash } = window.location;
  const path = normalizePath(pathname);
  if (path !== pathname) window.history.replaceState(null, "", `${path}${search}${hash}`);
}

// Another page opens at its top. A new query on the same page, such as
// another month, keeps the reader's place.
export function navigate(href: Href) {
  const { pathname, search } = window.location;
  if (`${pathname}${search}` === href) return;
  window.history.pushState(null, "", href);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  if (routeOf(href.split("?")[0] ?? href) !== routeOf(pathname)) window.scrollTo(0, 0);
}

// Rewrites the current history entry, for a URL that should have carried
// what the screen shows.
export function replace(href: Href) {
  window.history.replaceState(null, "", href);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}
