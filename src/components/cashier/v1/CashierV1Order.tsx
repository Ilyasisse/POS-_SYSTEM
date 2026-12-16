"use client";
import Link from "next/link";
import { v1DateTime } from "./format";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import type { V1OrderSummary, V1ReceiptSummary } from "@/lib/cashier/v1/contracts";
import { useV1Polling, v1Fetch } from "./useV1Polling";
import V1ReceiptPicker from "./V1ReceiptPicker";

export default function CashierV1Order({
  initialOrder,
  initialReceipts,
  returnTo,
}: {
  initialOrder: V1OrderSummary;
  initialReceipts: V1ReceiptSummary[];
  returnTo: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const url = "/api/cashier/v1/orders/" + encodeURIComponent(initialOrder.id);
  const { data, error, refresh } = useV1Polling(
    url,
    { order: initialOrder, receipts: initialReceipts },
    2500,
  );
  async function apply(receipt: V1ReceiptSummary) {
    setBusy(true);
    try {
      await v1Fetch(url + "/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receiptId: receipt.id }),
      });
      toast({ tone: "success", description: "Order #" + data.order.orderNumber + " paid." });
      router.push(returnTo);
      router.refresh();
    } catch (cause) {
      toast({
        tone: "error",
        description: cause instanceof Error ? cause.message : "Could not apply payment.",
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <Link href={returnTo} className="font-semibold underline">
        Back to unpaid orders
      </Link>
      <section className="bg-card space-y-3 rounded-2xl border p-5">
        <div className="flex justify-between gap-4">
          <h1 className="text-2xl font-bold">Order #{data.order.orderNumber}</h1>
          <p className="text-2xl font-bold">${data.order.amountDue} due</p>
        </div>
        <p>
          {data.order.cashierName} · {v1DateTime(data.order.createdAt)}
        </p>
        <ul className="space-y-2">
          {data.order.items.map((item) => (
            <li key={item.id}>
              <span className="font-semibold">
                {item.qty}× {item.name}
              </span>
              {item.modifiers.length ? (
                <p className="text-muted-foreground text-sm">{item.modifiers.join(", ")}</p>
              ) : null}
            </li>
          ))}
        </ul>
        {data.order.notes ? <p>Notes: {data.order.notes}</p> : null}
        <p className="font-semibold">{data.order.status === "PAID" ? "Paid" : "Unpaid"}</p>
      </section>
      {error ? (
        <p role="alert">
          {error}{" "}
          <button className="underline" onClick={() => void refresh()}>
            Retry
          </button>
        </p>
      ) : null}
      {data.order.status === "OPEN" ? (
        <V1ReceiptPicker
          receipts={data.receipts}
          amountDue={data.order.amountDue}
          busy={busy}
          onApply={(receipt) => void apply(receipt)}
        />
      ) : (
        <p>
          This order is already settled. Your other unpaid orders are available from the link above.
        </p>
      )}
    </main>
  );
}
