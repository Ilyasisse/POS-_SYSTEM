import Link from "next/link";
import CashierLiveSync from "@/components/cashier/shared/CashierLiveSync";
import OpenTableCard from "./OpenTableCard";
import { ToastOnMount } from "@/components/ui/toast";
import type { getCashierDashboard } from "@/lib/cashier/dashboard/dashboard.service";

export default function CashierDashboard({
  data,
}: {
  data: Awaited<ReturnType<typeof getCashierDashboard>>;
}) {
  const {
    currentUser,
    businessDayLabel,
    showEqualSplit,
    notice,
    tables,
    availableTables,
    openChecksByTable,
    tableTotals,
  } = data;
  return (
    <main className="bg-muted/35 text-foreground min-h-screen p-4 sm:p-6">
      <CashierLiveSync />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Cashier table settlement</h1>
          <p className="text-foreground mt-2 text-lg">Welcome {currentUser.fullName}</p>
          <p className="text-muted-foreground text-sm">Business day: {businessDayLabel}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            prefetch={false}
            href="/cashier/receipts"
            className="border-border bg-card hover:bg-muted rounded-xl border px-4 py-2 text-sm font-semibold"
          >
            Receipts
          </Link>
          <Link
            prefetch={false}
            href="/cashier/order"
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            New table order
          </Link>
          <Link
            prefetch={false}
            href="/cashier/takeaway"
            className="border-border bg-card hover:bg-muted rounded-xl border px-4 py-2 text-sm font-semibold"
          >
            Takeaway order
          </Link>
        </div>
        <Link
          prefetch={false}
          href="/cashier/customer-checkouts"
          className="rounded-xl border border-amber-600 px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300 dark:hover:bg-amber-900/30"
        >
          Customer payment review
        </Link>
      </div>

      {notice ? <ToastOnMount tone={notice.tone} description={notice.message} /> : null}

      {/*

      BRING BACK IF YOU WANT Occupied tables,Open order,Open order total

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <p className="text-sm text-muted-foreground">Occupied tables</p>
          <h2 className="mt-2 text-2xl font-bold">{tables.length}</h2>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <p className="text-sm text-muted-foreground">Open orders</p>
          <h2 className="mt-2 text-2xl font-bold">{openChecks.length}</h2>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <p className="text-sm text-muted-foreground">Open order total</p>
          <h2 className="mt-2 text-2xl font-bold">
            {formatMoney(openOrderTotal)}
          </h2>
        </div>
      </div> */}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {tables.length === 0 ? (
          <div className="border-border bg-card text-muted-foreground rounded-2xl border border-dashed p-6 text-sm shadow-sm md:col-span-2 xl:col-span-3">
            <h2 className="text-foreground text-lg font-bold">No occupied tables</h2>
            <p className="mt-2">
              Tables appear here only after an unpaid table order is sent. Use New table order to
              start service for an active table.
            </p>
          </div>
        ) : (
          tables.map((table) => (
            <OpenTableCard
              key={table.id}
              table={table}
              tableChecks={openChecksByTable.get(table.id) ?? []}
              tableTotal={tableTotals.get(table.id) ?? 0}
              availableTables={availableTables}
              showEqualSplit={showEqualSplit}
            />
          ))
        )}
      </section>
    </main>
  );
}
