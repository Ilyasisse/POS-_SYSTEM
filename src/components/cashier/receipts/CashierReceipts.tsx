import Link from "next/link";
import { Printer, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import ReceiptSearchForm from "./ReceiptSearchForm";
import { Table, TableCell, TableHead } from "@/components/ui/table";

import type { getPaidOrderReceipts } from "@/lib/cashier/receipts/receipts.queries";

const money = (value: unknown) => `$${Number(value ?? 0).toFixed(2)}`;

export default function CashierReceipts({
  data,
}: {
  data: Awaited<ReturnType<typeof getPaidOrderReceipts>>;
}) {
  const { q, allTime, orders } = data;

  return (
    <main className="bg-muted/35 min-h-dvh p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-muted-foreground text-sm font-semibold tracking-wide uppercase">
              Cashier
            </p>
            <h1 className="text-3xl font-bold">Customer receipts</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Find, review, and reprint paid order receipts.
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href="/cashier">Back to cashier</Link>
          </Button>
        </header>

        <Card className="p-4">
          <ReceiptSearchForm q={q} allTime={allTime} />
        </Card>

        <Card className="overflow-hidden p-0">
          {orders.length ? (
            <Table>
              <thead>
                <tr>
                  <TableHead>Order</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Closed</TableHead>
                  <TableHead>Receipt</TableHead>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id} className="border-b">
                    <TableCell className="font-semibold">#{order.orderNumber}</TableCell>
                    <TableCell>{order.customer?.fullName ?? "Walk-in"}</TableCell>
                    <TableCell>
                      <p>{order.table?.name ?? order.type.replace("_", " ")}</p>
                      <p className="text-muted-foreground text-xs">
                        {order.waiter?.fullName ?? order.cashier?.fullName ?? "Cafe staff"}
                      </p>
                    </TableCell>
                    <TableCell>{order._count.orderItems}</TableCell>
                    <TableCell>
                      {[...new Set(order.payments.map((payment) => payment.method))].join(", ") ||
                        "—"}
                    </TableCell>
                    <TableCell>{money(order.total)}</TableCell>
                    <TableCell>{order.closedAt?.toLocaleString() ?? "—"}</TableCell>
                    <TableCell>
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/print/orders/${order.id}`}>
                          <Printer /> Print
                        </Link>
                      </Button>
                    </TableCell>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState
              icon={ReceiptText}
              title="No paid receipts found"
              description={
                q
                  ? "Check the order number or search all time."
                  : "Paid orders will appear here after checkout."
              }
              className="m-4"
            />
          )}
        </Card>
      </div>
    </main>
  );
}
