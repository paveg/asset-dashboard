import { Popover } from "@base-ui/react/popover";
import { Tooltip } from "@base-ui/react/tooltip";
import { CircleAlert, Info, RotateCw, type LucideIcon } from "lucide-react";
import type { MouseEvent, ReactElement, ReactNode } from "react";
import { formatYen, toneClass, type Sign, type Tone } from "./money.ts";
import { navigate, type Href } from "./router.ts";

export function Card({
  label,
  className = "",
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={`flex min-w-0 flex-col rounded-2xl border border-border bg-surface p-5 md:p-6 ${className}`}
    >
      {children}
    </section>
  );
}

export function CardTitle({ children }: { children: ReactNode }) {
  return <h2 className="m-0 shrink-0 text-[15px] font-bold whitespace-nowrap">{children}</h2>;
}

export function SubTitle({ children }: { children: ReactNode }) {
  return <h3 className="m-0 text-[13px] font-bold text-muted">{children}</h3>;
}

// Every amount on screen goes through this. Without a tone it inherits the
// surrounding color. The sign, ¥ and digits never break apart.
export function Amount({
  value,
  sign = "negative",
  tone,
  className = "",
}: {
  value: number;
  sign?: Sign;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span className={`num whitespace-nowrap ${tone ? toneClass[tone] : ""} ${className}`}>
      {formatYen(value, sign)}
    </span>
  );
}

const popupClass =
  "z-50 max-w-72 rounded-lg bg-ink px-3 py-2 text-xs leading-normal text-surface shadow-sm outline-none";

// A tooltip for hover and keyboard focus on what `children` shows. Touch
// screens never see it, so whatever a phone user needs goes in a Hint.
// `label` names a trigger that shows no text of its own. `render` replaces
// the trigger's own button, such as with an SVG group inside a chart.
export function Tip({
  content,
  label,
  render,
  className = "",
  children,
}: {
  content: ReactNode;
  label?: string;
  render?: ReactElement;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={200}
        aria-label={label}
        render={render}
        className={`cursor-default rounded ${className}`}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={8}>
          <Tooltip.Popup className={popupClass}>{content}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// A popover that opens on hover on a desktop and on a tap or Enter
// everywhere. `children` is the button that opens it.
export function Hint({ content, children }: { content: ReactNode; children: ReactElement }) {
  return (
    <Popover.Root>
      <Popover.Trigger openOnHover delay={150} render={children} />
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} collisionPadding={16}>
          <Popover.Popup className={popupClass}>{content}</Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

// The ⓘ button that carries an explanation.
export function InfoButton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Hint content={children}>
      <button
        type="button"
        aria-label={label}
        className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted hover:text-ink"
      >
        <Info size={14} strokeWidth={1.75} aria-hidden />
      </button>
    </Hint>
  );
}

export function Skeleton({ className }: { className: string }) {
  return <div aria-hidden className={`animate-pulse rounded-lg bg-track ${className}`} />;
}

// What a card shows when its data has not arrived yet: quiet, in place.
export function Notice({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="m-0 flex items-center gap-2 py-2 text-[13px] text-muted">
      <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />
      {children}
    </p>
  );
}

export function LoadError({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Notice icon={CircleAlert}>読み込めませんでした</Notice>
      <button
        type="button"
        onClick={retry}
        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] text-accent hover:bg-bg"
      >
        <RotateCw size={14} strokeWidth={1.75} aria-hidden />
        再試行
      </button>
    </div>
  );
}

// A square icon button beside a month heading, such as 前の月.
export function MonthButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-[10px] border border-border bg-surface text-ink disabled:cursor-default disabled:text-border"
    >
      {children}
    </button>
  );
}

// A link to a screen of the app. A plain click opens it in place; a click
// with a modifier key, or a middle click, is left to the browser.
export function Link({
  href,
  className,
  label,
  children,
}: {
  href: Href;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };
  return (
    <a href={href} onClick={onClick} aria-label={label} className={className}>
      {children}
    </a>
  );
}

// Picks one of a few options, such as a period for a chart.
export function RangeSwitch<K extends string>({
  options,
  value,
  onChange,
  label = "期間",
}: {
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  label?: string;
}) {
  return (
    <fieldset
      aria-label={label}
      className="m-0 flex min-w-0 shrink-0 rounded-lg border-0 bg-bg p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={`h-8 cursor-pointer rounded-md px-3 text-xs ${
            option.key === value
              ? "bg-surface font-bold text-ink shadow-xs"
              : "text-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}
