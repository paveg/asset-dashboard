import { ChartLine, House, ReceiptJapaneseYen } from "lucide-react";
import { useSyncExternalStore } from "react";

// The Worker answers every path outside /api with the SPA, so these three
// paths load directly as well as through navigate().
export const ROUTES = [
  { page: "home", path: "/", label: "ホーム", icon: House },
  { page: "monthly", path: "/monthly", label: "収支", icon: ReceiptJapaneseYen },
  { page: "investments", path: "/investments", label: "投資", icon: ChartLine },
] as const;

export type Route = (typeof ROUTES)[number];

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

// Drops a trailing slash from the address bar on load, keeping the query.
export function normalizeLocation() {
  const { pathname, search, hash } = window.location;
  const path = normalizePath(pathname);
  if (path !== pathname) window.history.replaceState(null, "", `${path}${search}${hash}`);
}

export function navigate(path: Route["path"]) {
  if (window.location.pathname === path) return;
  window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  window.scrollTo(0, 0);
}
