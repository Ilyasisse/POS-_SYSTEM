"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { ArrowLeft, CheckCircle, History, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import SupplyPhoto from "@/components/inventory/SupplyPhoto";
import { cn } from "@/lib/utils";
import type { TakeSupplyResult } from "./actions";
import {
  isWithdrawable,
  type MobileSupply,
  type WithdrawalHistoryPage,
} from "./mobile-inventory-data";
import InventoryCardSkeletons from "./InventoryCardSkeletons";
import MobileWithdrawal from "./MobileWithdrawal";
import WithdrawalPagination from "./WithdrawalPagination";
import styles from "./loading.module.css";

const filters = [
  { value: "ALL", label: "All" },
  { value: "OK", label: "In stock" },
  { value: "LOW", label: "Low" },
  { value: "OUT", label: "Out" },
] as const;
type Filter = (typeof filters)[number]["value"];
type View = "catalog" | "withdrawal" | "history";
type Confirmed = Extract<TakeSupplyResult, { ok: true }>;

const goldButton = "min-h-11 rounded-xl bg-amber-400 font-bold text-neutral-950 hover:bg-amber-300";
const disabledText = "text-muted-foreground text-xs";

export default function MobileInventory({
  supplies,
  initialHistory,
  historyRevision,
  canTake,
  canSelectDate,
  date,
  today,
  takeSupply,
}: {
  supplies: MobileSupply[];
  initialHistory: WithdrawalHistoryPage;
  historyRevision: string;
  canTake: boolean;
  canSelectDate: boolean;
  date: string;
  today: string;
  takeSupply: (data: FormData) => Promise<TakeSupplyResult>;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>("catalog");
  const [selection, setSelection] = useState<MobileSupply | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [success, setSuccess] = useState<{ date: string; result: Confirmed } | null>(null);
  const [changingDate, startDateChange] = useTransition();
  const [refreshingHistory, startHistoryRefresh] = useTransition();
  const root = useRef<HTMLElement>(null);
  const scroll = useRef(0);
  const focusTarget = useRef<string | null>(null);
  const enteredView = useRef(false);
  const catalogDate = useRef(date);
  const sameViewDate = useRef<string | null>(null);
  const currentView = useRef<View>("catalog");

  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const next = event.state?.inventoryView;
      const nextView = next === "history" || next === "withdrawal" ? next : "catalog";
      currentView.current = nextView;
      setView(nextView);
      if (nextView === "catalog" && sameViewDate.current) {
        const preserved = sameViewDate.current;
        sameViewDate.current = null;
        router.replace("/inventory?date=" + encodeURIComponent(preserved), { scroll: false });
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [router]);

  useEffect(() => {
    if (!enteredView.current) return;
    const target =
      view === "catalog" && focusTarget.current
        ? document.getElementById(focusTarget.current)
        : null;
    (target ?? root.current?.querySelector<HTMLElement>("[data-inventory-heading]"))?.focus({
      preventScroll: true,
    });
    window.scrollTo({ top: view === "catalog" ? scroll.current : 0, behavior: "instant" });
  }, [view]);

  function open(next: "withdrawal" | "history", target: string, supply?: MobileSupply) {
    scroll.current = window.scrollY;
    focusTarget.current = target;
    catalogDate.current = date;
    enteredView.current = true;
    setSelection(supply ?? null);
    setSuccess(null);
    window.history.pushState({ inventoryView: next }, "");
    currentView.current = next;
    setView(next);
    if (next === "history") startHistoryRefresh(() => router.refresh());
  }

  function back() {
    if (date !== catalogDate.current) sameViewDate.current = date;
    window.history.back();
  }

  function showHistory(confirmed?: Confirmed) {
    if (currentView.current !== "withdrawal") return;
    if (confirmed) setSuccess({ date, result: confirmed });
    else startHistoryRefresh(() => router.refresh());
    setSelection(null);
    window.history.replaceState({ inventoryView: "history" }, "");
    currentView.current = "history";
    setView("history");
  }

  function changeDate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = String(new FormData(event.currentTarget).get("date"));
    if (!next || next > today || next === date) return;
    setSuccess(null);
    startDateChange(() => {
      router.replace("/inventory?date=" + encodeURIComponent(next), { scroll: false });
    });
  }

  const active = selection && supplies.find((supply) => supply.id === selection.id);
  const taking = view === "withdrawal" && selection;
  const history = view === "history";
  const loadingHistory = history && (changingDate || refreshingHistory);

  return (
    <section
      ref={root}
      aria-labelledby="mobile-inventory-heading"
      className="bg-background text-foreground px-3 lg:hidden"
    >
      <div className="mx-auto max-w-xl">
        {taking ? (
          <MobileWithdrawal
            supply={active?.stockUnit === taking.stockUnit ? active : taking}
            canSubmit={
              !!active && active.stockUnit === taking.stockUnit && isWithdrawable(active, canTake)
            }
            date={date}
            today={today}
            onBack={back}
            takeSupply={takeSupply}
            onSuccess={showHistory}
            onCheckHistory={() => showHistory()}
          />
        ) : (
          <div className="flex min-h-[calc(100dvh-4rem)] flex-col gap-3 pt-3 pb-4">
            <header className="flex items-center gap-2">
              {history ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label="Back to inventory"
                  onClick={back}
                >
                  <ArrowLeft aria-hidden="true" />
                </Button>
              ) : (
                <Button asChild variant="ghost" size="icon" className="size-11">
                  <Link href="/kitchen/cabitaan" prefetch={false} aria-label="Back to Cabitaan">
                    <ArrowLeft aria-hidden="true" />
                  </Link>
                </Button>
              )}
              <h1
                id="mobile-inventory-heading"
                data-inventory-heading
                tabIndex={-1}
                className="min-w-0 flex-1 text-2xl leading-tight font-bold wrap-anywhere"
              >
                {history ? "Recent withdrawals" : "Inventory"}
              </h1>
              {!history && (
                <Button
                  variant="outline"
                  size="icon"
                  id="mobile-inventory-history"
                  className="size-11"
                  aria-label="Recent withdrawals"
                  disabled={changingDate}
                  onClick={() => open("history", "mobile-inventory-history")}
                >
                  <History aria-hidden="true" />
                </Button>
              )}
            </header>

            {history && success?.date === date && (
              <WithdrawalConfirmation result={success.result} />
            )}

            {canSelectDate ? (
              <form
                key={date}
                onSubmit={changeDate}
                aria-busy={changingDate || loadingHistory}
                className="flex flex-wrap items-center gap-2"
              >
                <label htmlFor="mobile-inventory-date" className="text-sm font-medium">
                  {history ? "History date" : "Withdrawal date"}
                </label>
                <Input
                  id="mobile-inventory-date"
                  name="date"
                  type="date"
                  defaultValue={date}
                  max={today}
                  required
                  className="bg-card h-11 max-w-full min-w-32 flex-1 text-base"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={changingDate || loadingHistory}
                  className="min-h-11"
                >
                  {changingDate ? "Loading…" : "Use date"}
                </Button>
              </form>
            ) : (
              <p className="text-sm font-medium">
                {history ? "History date" : "Withdrawal date"} <time dateTime={date}>{date}</time>
              </p>
            )}

            {history ? (
              <WithdrawalHistory
                initial={initialHistory}
                revision={historyRevision}
                date={date}
                onBack={back}
                loading={loadingHistory}
              />
            ) : changingDate ? (
              <>
                <p role="status" className="sr-only">
                  Loading supplies…
                </p>
                <InventoryCardSkeletons />
              </>
            ) : (
              <MobileCatalog
                supplies={supplies}
                canTake={canTake}
                backdated={date !== today}
                search={search}
                filter={filter}
                setSearch={setSearch}
                setFilter={setFilter}
                onSelect={(supply, id) => open("withdrawal", id, supply)}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function WithdrawalHistory({
  initial,
  revision,
  date,
  onBack,
  loading,
}: {
  initial: WithdrawalHistoryPage;
  revision: string;
  date: string;
  loading: boolean;
  onBack: () => void;
}) {
  return (
    <>
      {loading ? (
        <>
          <p role="status" className="sr-only">
            Loading withdrawals…
          </p>
          <ul aria-hidden="true" className="space-y-2">
            {Array.from({ length: 4 }, (_, index) => (
              <li
                key={index}
                className="border-border bg-card grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2 rounded-xl border p-2"
              >
                <Skeleton className={cn(styles.wave, "aspect-[4/3] rounded-lg")} />
                <div className="space-y-2">
                  <Skeleton className={cn(styles.wave, "h-4 w-3/4")} />
                  <Skeleton className={cn(styles.wave, "h-3 w-1/3")} />
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <WithdrawalPagination key={revision} date={date} initial={initial}>
          {(movements) =>
            movements.length ? (
              <ul className="space-y-2" aria-label="Withdrawals on the selected date">
                {movements.map((movement) => (
                  <li
                    key={movement.id}
                    className="border-border bg-card grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-2 rounded-xl border p-2"
                  >
                    <SupplyPhoto
                      supplyId={movement.supplyId}
                      imageKey={movement.imageKey}
                      className="rounded-lg"
                      loadingClassName={styles.wave}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap justify-between gap-x-2">
                        <p className="text-sm font-semibold wrap-anywhere">{movement.name}</p>
                        <p className="text-sm font-bold wrap-anywhere text-amber-900 dark:text-amber-300">
                          {movement.quantityLabel}
                        </p>
                      </div>
                      <time
                        className="text-muted-foreground text-xs"
                        dateTime={movement.occurredAt}
                      >
                        {movement.timeLabel}
                      </time>
                      {movement.note && movement.note !== "Taken from inventory page" && (
                        <p className="text-muted-foreground text-xs wrap-anywhere">
                          {movement.note}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">
                No supplies withdrawn on this date.
              </p>
            )
          }
        </WithdrawalPagination>
      )}
      <div className="bg-background/95 sticky bottom-0 mt-auto pt-2 pb-[env(safe-area-inset-bottom)]">
        <Button className={cn(goldButton, "w-full")} onClick={onBack}>
          <Plus aria-hidden="true" />
          Take another supply
        </Button>
      </div>
    </>
  );
}

type SelectSupply = (supply: MobileSupply, id: string) => void;

function MobileCatalog({
  supplies,
  canTake,
  backdated,
  search,
  filter,
  setSearch,
  setFilter,
  onSelect,
}: {
  supplies: MobileSupply[];
  canTake: boolean;
  backdated: boolean;
  search: string;
  filter: Filter;
  setSearch: (value: string) => void;
  setFilter: (value: Filter) => void;
  onSelect: SelectSupply;
}) {
  const query = search.trim().toLowerCase();
  const visible = supplies.filter(
    (supply) =>
      (filter === "ALL" || supply.status === filter) &&
      (supply.name + " " + supply.unit).toLowerCase().includes(query),
  );
  return (
    <>
      {backdated && <p className={disabledText}>Availability shows current stock.</p>}
      {!canTake && (
        <p className={disabledText}>
          You can browse supplies. Withdrawal access is required to take stock.
        </p>
      )}
      <div className="relative">
        <label htmlFor="mobile-inventory-search" className="sr-only">
          Search supplies
        </label>
        <Search
          aria-hidden="true"
          className="text-muted-foreground pointer-events-none absolute top-3.5 left-3 size-4"
        />
        <Input
          id="mobile-inventory-search"
          type="search"
          placeholder="Search supplies…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="bg-card h-11 rounded-xl pl-9 text-base"
        />
      </div>
      <div role="group" aria-label="Filter by stock status" className="grid grid-cols-4 gap-1.5">
        {filters.map(({ value, label }) => (
          <Button
            key={value}
            type="button"
            variant="outline"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className="h-auto min-h-11 min-w-0 rounded-full px-1 text-center text-xs wrap-anywhere whitespace-normal aria-pressed:border-amber-400 aria-pressed:bg-amber-300 aria-pressed:text-neutral-950"
          >
            {label}
          </Button>
        ))}
      </div>
      {visible.length ? (
        <ul className="grid grid-cols-2 gap-2.5" aria-label="Supplies">
          {visible.map((supply) => (
            <MobileSupplyCard
              key={supply.id}
              supply={supply}
              canTake={canTake}
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : (
        <p
          role="status"
          className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm"
        >
          {supplies.length
            ? "No supplies match your search or filter."
            : "No supplies are available."}
        </p>
      )}
    </>
  );
}

function MobileSupplyCard({
  supply,
  canTake,
  onSelect,
}: {
  supply: MobileSupply;
  canTake: boolean;
  onSelect: SelectSupply;
}) {
  const id = "mobile-supply-" + supply.id;
  const enabled = isWithdrawable(supply, canTake);
  return (
    <li className="min-w-0">
      <button
        id={id}
        type="button"
        disabled={!enabled}
        onClick={() => onSelect(supply, id)}
        className="border-border bg-card focus-visible:outline-ring flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl border text-left focus-visible:outline-2 focus-visible:outline-offset-2 enabled:cursor-pointer enabled:hover:border-amber-500"
      >
        <SupplyPhoto
          supplyId={supply.id}
          imageKey={supply.imageKey}
          className="w-full"
          loadingClassName={styles.wave}
        />
        <span className="grid min-w-0 gap-1 p-2">
          <strong className="text-sm wrap-anywhere">{supply.name}</strong>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm wrap-anywhere">{supply.stockQtyLabel}</span>
            {supply.status === "LOW" && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950 dark:bg-amber-950 dark:text-amber-200">
                Low
              </span>
            )}
            {supply.status === "OUT" && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-950 dark:bg-red-950 dark:text-red-200">
                Out
              </span>
            )}
          </span>
          {!supply.hasUnitMapping && (
            <span className={disabledText}>Ask an admin to configure the stock unit.</span>
          )}
          {supply.hasUnitMapping && canTake && !enabled && supply.status !== "OUT" && (
            <span className={disabledText}>Less than one whole unit is available.</span>
          )}
        </span>
      </button>
    </li>
  );
}

function WithdrawalConfirmation({ result }: { result: Confirmed }) {
  const { confirmed, email } = result;
  return (
    <>
      <p
        role="status"
        className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-100 p-3 text-sm font-semibold text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
      >
        <CheckCircle aria-hidden="true" className="size-5 shrink-0" />
        <span className="wrap-anywhere">
          {confirmed.quantity} {confirmed.unit} {confirmed.name} withdrawn
        </span>
      </p>
      {(email === "failed" || email === "skipped") && (
        <p className="rounded-xl border border-amber-300 bg-amber-100 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Low-stock email unavailable. Ask an admin to check the inventory email settings.
        </p>
      )}
    </>
  );
}
