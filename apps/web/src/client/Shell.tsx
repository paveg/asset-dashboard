import type { LatestAssets } from "@asset-dashboard/db/types";
import { RefreshCw } from "lucide-react";
import { useState, useEffect, type MouseEvent, type ReactNode } from "react";
import { useApi } from "./api.ts";
import { cashFlowFreshness, formatDay } from "./dates.ts";
import { navigate, ROUTES, type Route } from "./router.ts";
import { Tip } from "./ui.tsx";

// Desktop: labeled buttons in the header. Phone: an icon-only tab bar at the
// bottom of the screen.
export function Shell({ current, children }: { current: Route; children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <div className="mx-auto flex max-w-[1120px] flex-col gap-4 px-4 pt-4 pb-28 md:gap-6 md:px-6 md:pt-6 md:pb-14">
        <header className="flex items-center justify-between gap-4 md:grid md:grid-cols-[1fr_auto_1fr]">
          <div className="flex items-center gap-2.5">
            <div aria-hidden className="size-[22px] rounded-md bg-accent" />
            <span className="text-[15px] font-bold md:max-lg:sr-only">asset-dashboard</span>
          </div>
          <nav aria-label="メイン" className="hidden gap-1 md:flex">
            {ROUTES.map((route) => (
              <NavLink key={route.path} route={route} current={current}>
                <route.icon
                  size={18}
                  strokeWidth={1.75}
                  aria-hidden
                  className={route === current ? "text-accent" : ""}
                />
                {route.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex min-h-16 flex-col items-end justify-center text-right text-xs text-muted sm:min-h-12 md:max-lg:col-span-3 md:max-lg:min-h-8 md:max-lg:flex-row md:max-lg:items-center md:max-lg:gap-4 lg:col-start-3">
            <AsOf />
            <Freshness />
          </div>
        </header>
        <main className="flex flex-col gap-4 md:gap-6">{children}</main>
      </div>
      <nav
        aria-label="メイン"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-border bg-surface px-2 pb-[max(12px,env(safe-area-inset-bottom))] md:hidden"
      >
        {ROUTES.map((route) => (
          <NavLink key={route.path} route={route} current={current} iconOnly>
            <route.icon size={24} strokeWidth={1.75} aria-hidden />
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function NavLink({
  route,
  current,
  iconOnly = false,
  children,
}: {
  route: Route;
  current: Route;
  iconOnly?: boolean;
  children: ReactNode;
}) {
  const active = route === current;
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    if (!active) navigate(route.path);
  };
  const className = iconOnly
    ? `flex h-[60px] items-center justify-center ${active ? "text-accent" : "text-muted"}`
    : `flex h-10 items-center gap-2 rounded-[10px] border px-2.5 text-sm whitespace-nowrap lg:px-3.5 ${
        active
          ? "border-border bg-surface font-bold text-ink"
          : "border-transparent text-muted hover:text-ink"
      }`;
  return (
    <a
      href={route.path}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={iconOnly ? route.label : undefined}
      className={className}
    >
      {children}
    </a>
  );
}

function Freshness() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const read = useApi<{ fetchedAt: string | null }>("/api/assets/freshness", now.getTime());
  if (read.status === "loading") return null;
  const { label, overdue } = cashFlowFreshness(
    read.status === "ready" ? read.data.fetchedAt : null,
    now,
  );
  return (
    <div>
      {label}
      {overdue && (
        <div className="text-loss md:max-lg:ml-4 md:max-lg:inline">入出金の取得が遅れています</div>
      )}
    </div>
  );
}

function AsOf() {
  const assets = useApi<LatestAssets | null>("/api/assets");
  if (assets.status !== "ready" || assets.data === null) return null;
  const { date, oldestDate } = assets.data;
  const range =
    date === oldestDate ? formatDay(date) : `${formatDay(oldestDate)}〜${formatDay(date)}`;
  return (
    <Tip
      content={`${range} 時点の残高`}
      className="num flex items-center gap-1.5 text-xs text-muted md:col-start-3 md:justify-self-end"
    >
      <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
      {formatDay(date)}
    </Tip>
  );
}
