import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, ListPlus } from "lucide-react";
import {
  TableColumnsHeader,
  AdminPage,
  Button,
  Card,
  ClearFiltersLink,
  DataTableCard,
  MetricCard,
  Table,
  TableCell,
} from "@/components/admin/shared";
import AutoSubmitInput from "@/components/AutoSubmitInput";
import { Label } from "@/components/ui/label";
import { ToastOnMount } from "@/components/ui/toast";
import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/admin/helper/formatMoney";
import { prisma } from "@/lib/prisma";
import {
  calculateSupplyDayTotal,
  calculateSupplyLineTotal,
  getSupplyHistoryStartDateKey,
  getTodaySupplyDateKey,
  resolveSupplyDateKey,
  supplyDateKeyToDatabaseDate,
} from "@/lib/supplies/supply-purchases";
import SupplyEntryForm from "./SupplyEntryForm";
import SupplyRowActions from "./SupplyRowActions";
import { closeSupplyDay, createSupplyPurchase, reopenSupplyDay } from "./actions";

type SupplyPageProps = {
  searchParams?: Promise<{ date?: string; supplyStatus?: string }>;
};

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

const quantityFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 3,
});

const unitPriceFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

function displayDate(dateKey: string) {
  const date = supplyDateKeyToDatabaseDate(dateKey);
  return date ? dateFormatter.format(date) : dateKey;
}

function shiftDate(dateKey: string, amount: number) {
  const date = supplyDateKeyToDatabaseDate(dateKey);
  if (!date) return dateKey;
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function formatQuantity(value: number) {
  return quantityFormatter.format(value);
}

function formatUnitPrice(value: number) {
  return unitPriceFormatter.format(value);
}

function statusNotice(status: string | undefined) {
  switch (status) {
    case "created":
      return {
        tone: "success",
        message: "Supply purchase added.",
      };
    case "updated":
      return {
        tone: "success",
        message: "Supply purchase updated.",
      };
    case "deleted":
      return {
        tone: "success",
        message: "Supply purchase deleted.",
      };
    case "closed_day":
      return { tone: "error", message: "Reopen this supply day before adding items." };
    case "invalid_date":
      return {
        tone: "error",
        message: "Choose a valid date that is not in the future.",
      };
    case "invalid_entry":
      return {
        tone: "error",
        message: "Enter an item, a positive quantity, and a valid unit price.",
      };
    case "not_found":
      return {
        tone: "error",
        message: "That Supply purchase could not be found.",
      };
    default:
      return null;
  }
}

function SupplyDateControls({ selectedDate, today }: { selectedDate: string; today: string }) {
  const previousDate = shiftDate(selectedDate, -1);
  const nextDate = shiftDate(selectedDate, 1);

  return (
    <Card className="p-4">
      <form method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="grid gap-2">
          <Label htmlFor="supply-date">Purchase date</Label>
          <AutoSubmitInput
            id="supply-date"
            name="date"
            type="date"
            defaultValue={selectedDate}
            max={today}
          />
        </div>
        <ClearFiltersLink href="/admin/supplies" show={selectedDate !== today} />
        <div className="flex gap-2 sm:ml-auto">
          <Button asChild type="button" variant="outline" size="icon" aria-label="Previous day">
            <Link prefetch={false} href={`/admin/supplies?date=${previousDate}`}>
              <ChevronLeft className="size-4" />
            </Link>
          </Button>
          <Button
            asChild={selectedDate !== today}
            type="button"
            variant="outline"
            size="icon"
            disabled={selectedDate === today}
            aria-label="Next day"
          >
            {selectedDate === today ? (
              <ChevronRight className="size-4" />
            ) : (
              <Link prefetch={false} href={`/admin/supplies?date=${nextDate}`}>
                <ChevronRight className="size-4" />
              </Link>
            )}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default async function SuppliesPage({ searchParams }: SupplyPageProps) {
  const view = await loadSuppliesPageData({ searchParams });
  if (!view) return null;
  const {
    notice,
    selectedDate,
    today,
    closed,
    day,
    entries,
    dailyTotal,
    totalQuantity,
    activeCatalogItems,
    catalogItems,
    history,
  } = view;
  return (
    <AdminPage
      title="Supply"
      description="Record the items bought each day and review the day’s total spending."
    >
      {notice ? (
        <ToastOnMount tone={notice.tone as "success" | "error"} description={notice.message} />
      ) : null}

      <SupplyDateControls selectedDate={selectedDate} today={today} />

      <SupplyDayStatus closed={closed} selectedDate={selectedDate} day={day} entries={entries} />

      <SupplyDayMetrics
        dailyTotal={dailyTotal}
        selectedDate={selectedDate}
        entries={entries}
        totalQuantity={totalQuantity}
      />

      <SupplyPurchaseEntry
        closed={closed}
        selectedDate={selectedDate}
        today={today}
        activeCatalogItems={activeCatalogItems}
      />

      <SupplyPurchaseList
        entries={entries}
        dailyTotal={dailyTotal}
        selectedDate={selectedDate}
        closed={closed}
        today={today}
        catalogItems={catalogItems}
      />

      <SupplyDayHistory history={history} />
    </AdminPage>
  );
}

type SuppliesPageViewData = NonNullable<Awaited<ReturnType<typeof loadSuppliesPageData>>>;

async function loadSuppliesPageData({ searchParams }: SupplyPageProps) {
  await requirePermission(PERMISSIONS.SUPPLY_MANAGE);
  const params = (await searchParams) ?? {};
  const today = getTodaySupplyDateKey();
  const selectedDate = resolveSupplyDateKey(params.date);
  const selectedDatabaseDate = supplyDateKeyToDatabaseDate(selectedDate);
  const historyStart = supplyDateKeyToDatabaseDate(getSupplyHistoryStartDateKey(today));

  if (!selectedDatabaseDate || !historyStart) return null;

  const [entries, historyEntries, day, catalogRows] = await Promise.all([
    prisma.supplyPurchase.findMany({
      where: { purchaseDate: selectedDatabaseDate },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.supplyPurchase.findMany({
      where: {
        purchaseDate: {
          gte: historyStart,
          lte: supplyDateKeyToDatabaseDate(today)!,
        },
      },
      select: { purchaseDate: true, quantity: true, unitPrice: true },
      orderBy: { purchaseDate: "desc" },
    }),
    prisma.supplyDay.findUnique({
      where: { purchaseDate: selectedDatabaseDate },
      include: { _count: { select: { payments: true } } },
    }),
    prisma.supplyCatalogItem.findMany({
      orderBy: [{ name: "asc" }, { unit: "asc" }],
    }),
  ]);
  const catalogItems = catalogRows.map((item) => ({
    id: item.id,
    name: item.name,
    unit: item.unit,
    defaultUnitPrice: item.defaultUnitPrice.toString(),
  }));
  const activeCatalogItems = catalogItems.filter((_, index) => catalogRows[index].isActive);
  const closed = Boolean(day?.closedAt);

  const dailyTotal = calculateSupplyDayTotal(entries);
  const totalQuantity = entries.reduce((total, entry) => total + Number(entry.quantity), 0);
  const history = new Map<
    string,
    { count: number; total: ReturnType<typeof calculateSupplyLineTotal> }
  >();
  for (const entry of historyEntries) {
    const dateKey = entry.purchaseDate.toISOString().slice(0, 10);
    const existing = history.get(dateKey);
    const lineTotal = calculateSupplyLineTotal(entry.quantity, entry.unitPrice);
    if (existing) {
      existing.count += 1;
      existing.total = existing.total.add(lineTotal);
    } else {
      history.set(dateKey, { count: 1, total: lineTotal });
    }
  }
  const notice = statusNotice(params.supplyStatus);

  return {
    notice,
    selectedDate,
    today,
    closed,
    day,
    entries,
    dailyTotal,
    totalQuantity,
    activeCatalogItems,
    catalogItems,
    history,
  };
}

function SupplyDayStatus({
  closed,
  selectedDate,
  day,
  entries,
}: Pick<SuppliesPageViewData, "closed" | "selectedDate" | "day" | "entries">) {
  return (
    <>
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-black">{closed ? "Supply day closed" : "Supply day open"}</p>
          <p className="text-muted-foreground text-sm">
            {closed
              ? `Payable from ${displayDate(shiftDate(selectedDate, 1))}.`
              : "Add every supply received, then close the day."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link prefetch={false} href="/admin/supplies/items">
              <ListPlus className="size-4" />
              Manage supply items
            </Link>
          </Button>
          {closed ? (
            <form action={reopenSupplyDay}>
              <input type="hidden" name="date" value={selectedDate} />
              <Button variant="outline" disabled={(day?._count.payments ?? 0) > 0}>
                Reopen day
              </Button>
            </form>
          ) : (
            <form action={closeSupplyDay}>
              <input type="hidden" name="date" value={selectedDate} />
              <Button disabled={entries.length === 0}>Close supply day</Button>
            </form>
          )}
        </div>
      </Card>
    </>
  );
}

function SupplyDayMetrics({
  dailyTotal,
  selectedDate,
  entries,
  totalQuantity,
}: Pick<SuppliesPageViewData, "dailyTotal" | "selectedDate" | "entries" | "totalQuantity">) {
  return (
    <>
      <section className="grid gap-4 sm:grid-cols-3">
        <MetricCard
          label="Daily total"
          value={formatMoney(Number(dailyTotal))}
          helper={displayDate(selectedDate)}
        />
        <MetricCard
          label="Purchase entries"
          value={entries.length}
          helper="Items recorded for this day"
        />
        <MetricCard
          label="Combined quantity"
          value={formatQuantity(totalQuantity)}
          helper="Across all recorded items"
        />
      </section>
    </>
  );
}

function SupplyPurchaseEntry({
  closed,
  selectedDate,
  today,
  activeCatalogItems,
}: Pick<SuppliesPageViewData, "closed" | "selectedDate" | "today" | "activeCatalogItems">) {
  return (
    <>
      {!closed ? (
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="font-black">Add a Supply purchase</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Unit price and the calculated line price are shown separately.
            </p>
          </div>
          <SupplyEntryForm
            key={selectedDate}
            today={today}
            purchaseDate={selectedDate}
            action={createSupplyPurchase}
            catalogItems={activeCatalogItems}
          />
          {activeCatalogItems.length === 0 ? (
            <p className="text-muted-foreground mt-3 text-sm">
              Create an active supply item before adding today&apos;s purchases.
            </p>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

function SupplyPurchaseList({
  entries,
  dailyTotal,
  selectedDate,
  closed,
  today,
  catalogItems,
}: Pick<
  SuppliesPageViewData,
  "entries" | "dailyTotal" | "selectedDate" | "closed" | "today" | "catalogItems"
>) {
  return (
    <>
      <DataTableCard
        footer={
          <p className="text-muted-foreground text-sm font-medium">
            {entries.length} item{entries.length === 1 ? "" : "s"} · Total{" "}
            {formatMoney(Number(dailyTotal))}
          </p>
        }
      >
        <Table>
          <TableColumnsHeader
            columns={[
              "Item",
              "Quantity",
              "Unit",
              "Unit price",
              "Line price",
              "Recorded by",
              "Actions",
            ]}
          />
          <tbody>
            {entries.length === 0 ? (
              <tr>
                <TableCell colSpan={7} className="text-muted-foreground py-12 text-center">
                  No Supply purchases have been recorded for {displayDate(selectedDate)}.
                </TableCell>
              </tr>
            ) : (
              entries.map((entry) => {
                const lineTotal = calculateSupplyLineTotal(entry.quantity, entry.unitPrice);
                return (
                  <tr key={entry.id} className="border-t align-top">
                    <TableCell className="font-semibold">{entry.itemName}</TableCell>
                    <TableCell className="tabular-nums">
                      {formatQuantity(Number(entry.quantity))}
                    </TableCell>
                    <TableCell>{entry.unit}</TableCell>
                    <TableCell className="tabular-nums">
                      {formatUnitPrice(Number(entry.unitPrice))}
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {formatMoney(Number(lineTotal))}
                    </TableCell>
                    <TableCell>{entry.createdBy.fullName}</TableCell>
                    <TableCell>
                      {!closed ? (
                        <SupplyRowActions
                          id={entry.id}
                          itemName={entry.itemName}
                          quantity={entry.quantity.toString()}
                          unitPrice={entry.unitPrice.toString()}
                          purchaseDate={selectedDate}
                          maxDate={today}
                          catalogItemId={entry.catalogItemId}
                          catalogItems={catalogItems}
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">Locked</span>
                      )}
                    </TableCell>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      </DataTableCard>
    </>
  );
}

function SupplyDayHistory({ history }: Pick<SuppliesPageViewData, "history">) {
  return (
    <>
      <Card className="p-5">
        <div className="flex items-center gap-2">
          <CalendarDays className="size-5" />
          <div>
            <h2 className="font-black">Recent Supply days</h2>
            <p className="text-muted-foreground text-sm">
              Days with purchases in the last 30 calendar days.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {history.size === 0 ? (
            <p className="text-muted-foreground text-sm">No Supply history yet.</p>
          ) : (
            [...history.entries()].map(([dateKey, value]) => (
              <Link
                prefetch={false}
                key={dateKey}
                href={`/admin/supplies?date=${dateKey}`}
                className="bg-muted/30 hover:bg-muted flex items-center justify-between gap-3 rounded-xl border px-3 py-3 transition-colors"
              >
                <span>
                  <span className="block text-sm font-semibold">{displayDate(dateKey)}</span>
                  <span className="text-muted-foreground text-xs">
                    {value.count} item{value.count === 1 ? "" : "s"}
                  </span>
                </span>
                <strong className="tabular-nums">{formatMoney(Number(value.total))}</strong>
              </Link>
            ))
          )}
        </div>
      </Card>
    </>
  );
}
