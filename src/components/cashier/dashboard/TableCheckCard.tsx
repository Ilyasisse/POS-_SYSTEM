import type { CashierOpenCheck } from "@/lib/cashier/tables/table-checks";

function formatMoney(value: number) {
  return `$${value.toFixed(2)}`;
}

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

function formatDateTime(date: Date) {
  return timeFormatter.format(date);
}

export default function TableCheckCard({ check }: { check: CashierOpenCheck }) {
  return (
    <div key={check.key} className="border-border rounded-xl border px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-foreground font-semibold">Order #{check.orderNumber}</p>
        <p className="text-foreground font-bold">{formatMoney(check.total)}</p>
      </div>

      <div className="mt-2 space-y-2">
        {check.rounds.map((round) => (
          <div key={round.id} className="bg-muted/50 rounded-lg px-2.5 py-2">
            <p className="text-muted-foreground text-xs font-semibold">
              Round {round.tableCheckRound ?? 1} · {formatDateTime(round.createdAt)}
              {round.cashierName ? ` by ${round.cashierName}` : ""}
            </p>
            <p className="text-muted-foreground mt-1 text-sm">
              {round.items.map((item) => `${item.qty}x ${item.productName}`).join(", ")}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
