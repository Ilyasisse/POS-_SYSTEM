"use client";
import { useState } from "react";
import { v1DateTime } from "./format";
import type { V1ReceiptSummary } from "@/lib/cashier/v1/contracts";

export default function V1ReceiptPicker({
  receipts,
  amountDue,
  busy,
  onApply,
}: {
  receipts: V1ReceiptSummary[];
  amountDue: string;
  busy: boolean;
  onApply: (receipt: V1ReceiptSummary) => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase();
  const visible = receipts.filter((receipt) =>
    [receipt.amount, receipt.senderName, receipt.reference, ...receipt.identifiers]
      .join(" ")
      .toLocaleLowerCase()
      .includes(term),
  );
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">Unassigned Payments</h2>
      <p className="text-muted-foreground text-sm">
        Choose the customer’s transfer. The amount must exactly match ${amountDue}. All cashiers
        share this list.
      </p>
      <input
        aria-label="Search unassigned payments"
        placeholder="Search sender, phone, amount, or reference"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="bg-background w-full rounded-xl border p-3"
      />
      {!visible.length ? <p>No matching unassigned payments.</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {visible.map((receipt) => (
          <article key={receipt.id} className="bg-card space-y-2 rounded-xl border p-4">
            <p className="text-lg font-bold">
              ${receipt.amount} · {receipt.senderName ?? "Sender unavailable"}
            </p>
            {receipt.identifiers.length ? (
              <p className="text-sm break-words">{receipt.identifiers.join(" · ")}</p>
            ) : null}
            <p className="text-muted-foreground text-sm">
              {v1DateTime(receipt.transactionAt ?? receipt.receivedAt)} · Nairobi
            </p>
            <p className="text-sm break-all">Tix: {receipt.reference ?? "Unavailable"}</p>
            <button
              disabled={busy || receipt.amount !== amountDue}
              onClick={() => onApply(receipt)}
              className="disabled:bg-muted disabled:text-muted-foreground rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white"
            >
              {receipt.amount === amountDue ? "Apply transfer" : "Amount does not match"}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
