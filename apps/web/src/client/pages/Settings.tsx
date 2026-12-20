import { Select } from "@base-ui/react/select";
import {
  WITHDRAWAL_MONTH_OFFSETS,
  type AccountSummary,
  type CardSettlementRow,
} from "@asset-dashboard/db/types";
import { Check, CircleAlert, Inbox } from "lucide-react";
import { useState, type ReactNode } from "react";
import { putJson, useApi } from "../api.ts";
import {
  billingNote,
  bodyOf,
  dayLabel,
  draftOf,
  OFFSET_LABELS,
  sameDraft,
  savedOf,
  type Draft,
} from "../card-settings.ts";
import { bankLabels, type CashForecast, type BankLabels } from "../cash-scope.ts";
import {
  Card,
  CardTitle,
  InfoButton,
  LoadError,
  Notice,
  SelectChevron,
  selectBox,
  TextSkeleton,
  Tip,
} from "../ui.tsx";

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
const DAY_OPTIONS = DAYS.map((day) => ({ value: day, label: dayLabel(day) }));
const OFFSET_OPTIONS = WITHDRAWAL_MONTH_OFFSETS.map((offset) => ({
  value: offset,
  label: OFFSET_LABELS[offset],
}));

export function SettingsPage() {
  return (
    <>
      <Card label="最低確保残高" className="gap-2">
        <CardTitle>最低確保残高</CardTitle>
        <p className="text-sm text-muted">全口座の合計で確保しておきたい金額を入力してください。</p>
        <Reserve />
      </Card>
      <Card label="カード" className="gap-2">
        <div className="flex items-center gap-1">
          <CardTitle>カード</CardTitle>
          <InfoButton label="カードの設定について">
            締め日までの利用分を、引き落とし月の引き落とし日に引き落とし口座から引きます。土日は翌営業日です。
          </InfoButton>
        </div>
        <Cards />
      </Card>
    </>
  );
}

function Reserve() {
  const forecast = useApi<CashForecast>("/api/cash-forecast");
  if (forecast.status === "loading")
    return <div className="h-10 animate-pulse rounded-lg bg-track" />;
  if (forecast.status === "error") return <LoadError retry={forecast.retry} />;
  return <ReserveForm initial={forecast.data.total.floor} />;
}

function ReserveForm({ initial }: { initial: number }) {
  const [value, setValue] = useState(String(initial));
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const floor = Number(value);
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(floor);
  const saving = status === "saving";
  return (
    <form
      className="flex flex-wrap items-center gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setStatus("saving");
        const ok = await putJson("/api/balance-floors", { scope: "total", floor });
        setStatus(ok ? "saved" : "error");
      }}
    >
      <label className="flex items-center gap-2">
        <input
          aria-label="最低確保残高"
          inputMode="numeric"
          className="num h-10 w-36 rounded-lg border border-border px-3 text-right"
          value={value}
          disabled={saving}
          aria-invalid={!valid}
          onChange={(event) => {
            setValue(event.target.value);
            setStatus("idle");
          }}
        />
        円
      </label>
      <button
        type="submit"
        disabled={!valid || saving}
        className="h-10 rounded-[10px] bg-accent px-3.5 text-sm font-bold text-surface disabled:bg-track disabled:text-muted"
      >
        {saving ? "保存中…" : "保存"}
      </button>
      <output className="text-sm">
        {!valid && <span className="text-loss">0以上の整数を入力してください</span>}
        {status === "saved" && "保存しました"}
        {status === "error" && (
          <span className="text-loss">保存できませんでした。もう一度お試しください</span>
        )}
      </output>
    </form>
  );
}

function Cards() {
  const cards = useApi<CardSettlementRow[]>("/api/card-settlements");
  const banks = useApi<AccountSummary[]>("/api/banks");
  if (cards.status === "loading" || banks.status === "loading") {
    return (
      <ul aria-hidden className="m-0 flex list-none flex-col p-0">
        <RowSkeleton />
        <RowSkeleton />
      </ul>
    );
  }
  if (cards.status === "error") return <LoadError retry={cards.retry} />;
  if (banks.status === "error") return <LoadError retry={banks.retry} />;
  if (cards.data.length === 0) {
    return <Notice icon={Inbox}>カードのデータはまだありません</Notice>;
  }
  const labelOf = bankLabels(banks.data);
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {cards.data.map((row) => (
        <CardRow key={row.card.externalId} row={row} banks={banks.data} labelOf={labelOf} />
      ))}
    </ul>
  );
}

// A card's row before the data arrives, laid out as CardRow lays it out.
function RowSkeleton() {
  return (
    <li className={itemClass}>
      <div className={rowClass}>
        <div className="flex min-w-0 flex-col lg:w-48 lg:self-center">
          <TextSkeleton sample="カードの名前" className="font-bold" />
          <TextSkeleton sample="カード会社" className="text-xs" />
        </div>
        <div className={fieldsClass}>
          <FieldSkeleton label="引き落とし口座" className="col-span-3 lg:col-span-1" />
          <FieldSkeleton label="締め日" />
          <FieldSkeleton label="引き落とし月" />
          <FieldSkeleton label="引き落とし日" />
        </div>
        <div className="flex items-center gap-3 lg:flex-col lg:items-end lg:gap-1">
          <div className="h-10 w-[74px] animate-pulse rounded-[10px] bg-track" />
        </div>
      </div>
      <TextSkeleton
        sample="締め日と引き落とし日は、6か月中6か月の引き落とし額と一致します"
        className={noteClass}
      />
    </li>
  );
}

function FieldSkeleton({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <span className="text-[11px] text-muted">{label}</span>
      <div className={`${selectBox} animate-pulse bg-track`} />
    </div>
  );
}

const itemClass = "flex flex-col gap-2 border-b border-border py-4 last:border-b-0";
const rowClass = "flex flex-col gap-3 lg:flex-row lg:items-end lg:gap-4";
const noteClass = "text-xs text-muted";
const fieldsClass = "grid min-w-0 grow grid-cols-3 gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr]";

type SaveState = "idle" | "saving" | "failed";

function CardRow({
  row,
  banks,
  labelOf,
}: {
  row: CardSettlementRow;
  banks: AccountSummary[];
  labelOf: BankLabels;
}) {
  const [saved, setSaved] = useState(() => savedOf(row));
  const [draft, setDraft] = useState(() => draftOf(row));
  const [state, setState] = useState<SaveState>("idle");
  const body = bodyOf(draft);
  const set = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
    setState("idle");
  };
  const save = async () => {
    if (body === null) return;
    setState("saving");
    const ok = await putJson(
      `/api/card-settlements/${encodeURIComponent(row.card.externalId)}`,
      body,
    );
    if (ok) setSaved(draft);
    setState(ok ? "idle" : "failed");
  };
  const name = `${row.card.institution} ${row.card.name}`;
  const suggested =
    saved.bankExternalId === null &&
    row.bank?.source === "derived" &&
    draft.bankExternalId === row.bank.externalId;
  const inferred = row.billing.source === "inferred" && !bodyOf(saved)?.billing;

  return (
    <li className={itemClass}>
      <div className={rowClass}>
        <div className="flex min-w-0 flex-col lg:w-48 lg:self-center">
          <span className="font-bold wrap-anywhere">{row.card.name}</span>
          <span className="text-xs wrap-anywhere text-muted">{row.card.institution}</span>
        </div>
        <div className={fieldsClass}>
          <Picker
            label="引き落とし口座"
            cardName={name}
            className="col-span-3 lg:col-span-1"
            value={draft.bankExternalId}
            options={banks.map((bank) => ({ value: bank.externalId, label: labelOf(bank) }))}
            onChange={(bankExternalId) => set({ bankExternalId })}
            tag={suggested && <EstimateTag tip="口座振替の履歴から推定。保存すると確定します" />}
          />
          <Picker
            label="締め日"
            cardName={name}
            value={draft.closingDay}
            options={DAY_OPTIONS}
            onChange={(closingDay) => set({ closingDay })}
          />
          <Picker
            label="引き落とし月"
            cardName={name}
            value={draft.withdrawalMonthOffset}
            options={OFFSET_OPTIONS}
            onChange={(withdrawalMonthOffset) => set({ withdrawalMonthOffset })}
          />
          <Picker
            label="引き落とし日"
            cardName={name}
            value={draft.withdrawalDay}
            options={DAY_OPTIONS}
            onChange={(withdrawalDay) => set({ withdrawalDay })}
          />
        </div>
        <div className="flex items-center gap-3 lg:flex-col lg:items-end lg:gap-1">
          <button
            type="button"
            onClick={save}
            disabled={body === null || sameDraft(draft, saved) || state === "saving"}
            aria-label={`${name}を保存`}
            className="flex h-10 cursor-pointer items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[13px] font-bold text-surface disabled:cursor-default disabled:bg-track disabled:text-muted"
          >
            <Check size={16} strokeWidth={1.75} aria-hidden />
            保存
          </button>
          {state === "failed" && (
            <span role="alert" className="flex items-center gap-1 text-xs text-loss">
              <CircleAlert size={14} strokeWidth={1.75} aria-hidden />
              保存できませんでした
            </span>
          )}
        </div>
      </div>
      <p className={`m-0 ${noteClass}`}>
        {inferred && (
          <span className="mr-1.5">
            <EstimateTag tip="締め日、引き落とし月、引き落とし日を引き落としの履歴から推定。保存すると確定します" />
          </span>
        )}
        {billingNote(row.billing, saved)}
      </p>
    </li>
  );
}

function EstimateTag({ tip }: { tip: string }) {
  return (
    <Tip content={tip} className="border border-border px-1 text-[10px] text-muted">
      推定
    </Tip>
  );
}

function Picker<T extends string | number>({
  label,
  cardName,
  value,
  options,
  onChange,
  tag,
  className = "",
}: {
  label: string;
  cardName: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  tag?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <Select.Root
        items={options}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <div className="flex items-center gap-1.5">
          <Select.Label className="text-[11px] text-muted">{label}</Select.Label>
          {tag}
        </div>
        <Select.Trigger
          aria-description={cardName}
          className={`${selectBox} flex items-center justify-between gap-2 px-3 data-[popup-open]:border-muted`}
        >
          <Select.Value className="truncate data-[placeholder]:text-muted" placeholder="未設定" />
          <Select.Icon className="flex shrink-0">
            <SelectChevron />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
            <Select.Popup className="max-h-[min(var(--available-height),320px)] min-w-[var(--anchor-width)] overflow-y-auto rounded-[10px] border border-border bg-surface py-1 shadow-sm outline-none">
              <Select.List>
                {options.map((option) => (
                  <Select.Item
                    key={option.value}
                    value={option.value}
                    className="grid h-9 cursor-pointer grid-cols-[16px_1fr] items-center gap-2 pr-4 pl-2.5 text-[13px] outline-none data-[highlighted]:bg-bg data-[selected]:font-bold"
                  >
                    <Select.ItemIndicator className="col-start-1 text-accent">
                      <Check size={14} strokeWidth={2} aria-hidden />
                    </Select.ItemIndicator>
                    <Select.ItemText className="col-start-2 whitespace-nowrap">
                      {option.label}
                    </Select.ItemText>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
