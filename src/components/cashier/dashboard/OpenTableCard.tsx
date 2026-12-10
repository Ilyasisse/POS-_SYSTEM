import Link from "next/link";
import TableCheckCard from "./TableCheckCard";
import CashierPaymentDialog from "@/components/cashier/payments/CashierPaymentDialog";
import TableTransferForm from "./TableTransferForm";
import type { getCashierDashboard } from "@/lib/cashier/dashboard/dashboard.service";

type DashboardData = Awaited<ReturnType<typeof getCashierDashboard>>;

function formatMoney(value: number) {
  return `$${value.toFixed(2)}`;
}

export default function OpenTableCard({
  table,
  tableChecks,
  tableTotal,
  availableTables,
  showEqualSplit,
}: {
  table: DashboardData["tables"][number];
  tableChecks: import("@/lib/cashier/tables/table-checks").CashierOpenCheck[];
  availableTables: DashboardData["availableTables"];
  showEqualSplit: boolean;
  tableTotal: number;
}) {
  return (
    <article key={table.id} className="border-border bg-card rounded-2xl border p-4 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-foreground text-3xl font-bold">{table.name}</h2>
        </div>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700 uppercase dark:bg-amber-950/40 dark:text-amber-300">
          occupied
        </span>
      </div>

      <div className="bg-muted/50 mb-4 rounded-xl px-3 py-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Open orders</span>
          <span className="font-semibold">{tableChecks.length}</span>
        </div>
        <div className="mt-1 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Table total</span>
          <span className="font-semibold">{formatMoney(tableTotal)}</span>
        </div>
      </div>

      <div className="space-y-3">
        {tableChecks.map((check) => (
          <TableCheckCard key={check.key} check={check} />
        ))}
      </div>
      <div className="mt-4 grid gap-2">
        <Link
          prefetch={false}
          href={`/cashier/order?tableId=${encodeURIComponent(table.id)}`}
          className="block rounded-xl bg-emerald-600 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Add order
        </Link>
        <CashierPaymentDialog
          tableId={table.id}
          tableName={table.name}
          amountDue={tableTotal}
          showEqualSplit={showEqualSplit}
        />
        {availableTables.length ? (
          <TableTransferForm table={table} availableTables={availableTables} />
        ) : null}
      </div>
    </article>
  );
}
