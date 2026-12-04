import { Popover } from "@base-ui/react/popover";
import { Tooltip } from "@base-ui/react/tooltip";
import { ChevronDown, CircleAlert, Info, RotateCw, type LucideIcon } from "lucide-react";
import {
  useCallback,
  useId,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { formatYen, toneClass, type Sign, type Tone } from "./money.ts";
import { navigate, type Href } from "./router.ts";
import { heightAt, parseHeights, rememberHeight, type SettledHeights } from "./settled-heights.ts";

export function Card({
  label,
  className = "",
  style,
  ref,
  children,
}: {
  label?: string;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section
      ref={ref}
      aria-label={label}
      style={style}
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

export function Skeleton({ className, style }: { className: string; style?: CSSProperties }) {
  return (
    <div aria-hidden style={style} className={`animate-pulse rounded-lg bg-track ${className}`} />
  );
}

// A placeholder for a line of text, as tall as that line: `className`
// carries the text's own size, and `sample` sets its width.
export function TextSkeleton({ sample, className = "" }: { sample: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={`block w-fit animate-pulse rounded-md bg-track whitespace-nowrap text-transparent select-none ${className}`}
    >
      {sample}
    </span>
  );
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

// Every select's box. The value starts 12px in and the chevron sits 12px
// from the right edge, on a native select and a Base UI one alike.
export const selectBox =
  "h-10 min-w-0 cursor-pointer rounded-[10px] border border-border bg-surface text-[13px] text-ink hover:border-muted";

export function SelectChevron({ className = "" }: { className?: string }) {
  return (
    <ChevronDown
      size={16}
      strokeWidth={1.75}
      aria-hidden
      className={`pointer-events-none shrink-0 text-muted ${className}`}
    />
  );
}

// A native select drawn like the others. The browser's own arrow, which
// sits against the border on some platforms, gives way to the chevron.
export function NativeSelect({
  label,
  value,
  onChange,
  className = "",
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`relative flex min-w-0 items-center ${className}`}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${selectBox} w-full appearance-none pr-9 pl-3 text-ellipsis`}
      >
        {children}
      </select>
      <SelectChevron className="absolute right-[13px]" />
    </span>
  );
}

// A section whose body folds away behind its heading below lg, and stays
// open from lg up, where it has a column of its own. `summary` shows beside the heading while folded. Its
// owner holds `open`, as a box that remembers its height must know it.
export function Disclosure({
  title,
  summary,
  open,
  onOpenChange: setOpen,
  children,
}: {
  title: string;
  summary?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="-mx-2 flex h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-left hover:bg-bg lg:hidden"
      >
        <SubTitle>{title}</SubTitle>
        <span className="min-w-0 grow text-xs text-muted">{summary}</span>
        <ChevronDown
          size={18}
          strokeWidth={1.75}
          aria-hidden
          className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div className="hidden pb-1 lg:block">
        <SubTitle>{title}</SubTitle>
      </div>
      <div id={id} className={open ? "" : "hidden lg:block"}>
        {children}
      </div>
    </div>
  );
}

const HEIGHT_KEY = "asset-dashboard:height:";

function storedHeights(key: string): SettledHeights {
  try {
    return parseHeights(localStorage.getItem(HEIGHT_KEY + key));
  } catch {
    return [];
  }
}

// How long a height holds before it counts as settled.
const SETTLE_MS = 300;

// A box whose length is known only once its data arrives, such as a card
// with a list in it. It remembers the height it settled at for this window
// width, and holds that height while loading, so what sits below it stays
// put. Only pixel heights are stored. A page being left can lay out once
// more on its way out, so a height is kept only once it has held a moment,
// and never after pagehide. A box the reader has changed, such as by
// opening a section that every visit opens folded, is not `asOpened`, and
// its height is not kept.
export function useSettledHeight(key: string, ready: boolean, asOpened = true) {
  const [width] = useState(() => window.innerWidth);
  const [reserved] = useState(() => heightAt(storedHeights(key), width));
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!ready || !asOpened || element === null) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const save = () => {
        const height = Math.round(element.getBoundingClientRect().height);
        if (window.innerWidth !== width || height === 0) return;
        try {
          const heights = rememberHeight(storedHeights(key), width, height);
          localStorage.setItem(HEIGHT_KEY + key, JSON.stringify(heights));
        } catch {
          // Blocked or full storage leaves the skeleton at its own height.
        }
      };
      const observer = new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(save, SETTLE_MS);
      });
      const stop = () => {
        clearTimeout(timer);
        observer.disconnect();
      };
      observer.observe(element);
      window.addEventListener("pagehide", stop);
      return () => {
        stop();
        window.removeEventListener("pagehide", stop);
      };
    },
    [key, ready, asOpened, width],
  );
  const style: CSSProperties | undefined =
    !ready && reserved !== undefined ? { minHeight: reserved } : undefined;
  return { ref, style };
}
