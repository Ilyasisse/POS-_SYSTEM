"use client";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import type { V1OrderSummary, V1ReceiptSummary } from "@/lib/cashier/v1/contracts";
import { useV1Polling, v1Fetch } from "./useV1Polling";
import V1ReceiptPicker from "./V1ReceiptPicker";
import { v1DateTime } from "./format";

type History = {
  orderNumber: number | null;
  reference: string | null;
  id: string;
  receiptId: string;
  orderId: string | null;
  actor: string;
  action: string;
  createdAt: string;
  reason: string | null;
};
type Review = {
  orders: V1OrderSummary[];
  assigned: V1ReceiptSummary[];
  available: V1ReceiptSummary[];
  history: History[];
};

export default function CashierV1Review({ initial }: { initial: Review }) {
  const { data, error, refresh } = useV1Polling("/api/cashier/v1/review", initial, 2500);
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [orderId, setOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [reversing, setReversing] = useState<V1ReceiptSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = data.orders.find((order) => order.id === orderId);
  const visible = data.orders.filter((order) =>
    ("#" + order.orderNumber + " " + order.cashierName + " " + order.amountDue)
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  async function mutate(url: string, body: object, success: string) {
    setBusy(true);
    try {
      await v1Fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      toast({ tone: "success", description: success });
      setReversing(null);
      setReason("");
    } catch (cause) {
      toast({
        tone: "error",
        description: cause instanceof Error ? cause.message : "Correction failed.",
      });
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
      <h2 className="text-2xl font-bold">Cashier V1 payment review</h2>
      <p>
        Unassign an incorrect transfer, then select the correct unpaid order and apply the transfer
        below.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <h3 className="text-lg font-bold">Assigned V1 transfers</h3>
      {!data.assigned.length ? <p>No assigned V1 transfers.</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {data.assigned.map((receipt) => (
          <article key={receipt.id} className="space-y-2 rounded-xl border p-4">
            <p className="font-bold">
              ${receipt.amount} · {receipt.senderName}
            </p>
            <p>
              Tix {receipt.reference} · {v1DateTime(receipt.transactionAt ?? receipt.receivedAt)}
            </p>
            <p>
              Order #{receipt.assignedOrder?.orderNumber} · {receipt.assignedOrder?.cashierName}
            </p>
            <p className="text-sm">Applied by {receipt.assignedByName ?? "Unknown staff"}</p>
            <button
              disabled={busy}
              className="rounded-lg border px-4 py-2 font-semibold"
              onClick={() => {
                setReversing(receipt);
                setReason("");
              }}
            >
              Unassign transfer
            </button>
          </article>
        ))}
      </div>
      {reversing ? (
        <form
          className="space-y-3 rounded-xl border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate(
              "/api/manager/payment-receipts/" + encodeURIComponent(reversing.id) + "/reverse",
              { reason, expectedOrderId: reversing.assignedOrder?.id },
              "Transfer unassigned. The original order is unpaid again.",
            );
          }}
        >
          <p className="font-semibold">
            Unassign Tix {reversing.reference} from order #{reversing.assignedOrder?.orderNumber}
          </p>
          <label className="block">
            Correction reason
            <input
              required
              minLength={5}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="bg-background mt-1 block w-full rounded-lg border p-3"
            />
          </label>
          <p className="text-sm">
            At least 5 characters. The original cashier’s outstanding balance will increase.
          </p>
          <button
            type="submit"
            disabled={busy || reason.trim().length < 5}
            className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            Confirm unassignment
          </button>
          <button
            type="button"
            disabled={busy}
            className="ml-3 underline"
            onClick={() => setReversing(null)}
          >
            Cancel
          </button>
        </form>
      ) : null}
      <h3 className="text-lg font-bold">Apply to an unpaid V1 order</h3>
      <input
        aria-label="Search unpaid V1 orders"
        className="bg-background w-full rounded-xl border p-3"
        placeholder="Search order number, cashier, or amount"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <label className="block">
        Unpaid order
        <select
          aria-label="Unpaid order"
          value={orderId}
          onChange={(event) => setOrderId(event.target.value)}
          className="bg-background mt-1 block w-full rounded-xl border p-3"
        >
          <option value="">Select an order</option>
          {visible.map((order) => (
            <option key={order.id} value={order.id}>
              #{order.orderNumber} · {order.cashierName} · ${order.amountDue}
            </option>
          ))}
        </select>
      </label>
      {selected ? (
        <V1ReceiptPicker
          receipts={data.available}
          amountDue={selected.amountDue}
          busy={busy}
          onApply={(receipt) =>
            void mutate(
              "/api/cashier/v1/orders/" + encodeURIComponent(selected.id) + "/payments",
              { receiptId: receipt.id },
              "Transfer applied to order #" + selected.orderNumber + ".",
            )
          }
        />
      ) : null}
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">Recent V1 assignment history</summary>
        <ul className="mt-3 space-y-3">
          {data.history.map((event) => (
            <li key={event.id} className="border-t pt-2 text-sm">
              <p>
                {event.action === "cashier_v1.assignment_reversed" ? "Unassigned" : "Assigned"} ·{" "}
                {event.actor} ·{" "}
                {new Date(event.createdAt).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" })}
              </p>
              <p>
                Receipt {event.receiptId} · Order {event.orderId}
              </p>
              {event.reason ? <p>Reason: {event.reason}</p> : null}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
