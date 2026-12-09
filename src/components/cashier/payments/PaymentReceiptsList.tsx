"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useCashierPayment, ReceiptTab } from "@/hooks/cashier/useCashierPayment";
const money = (value: number) => `$${value.toFixed(2)}`;
const tabLabels: Record<ReceiptTab, string> = {
  AVAILABLE: "Available",
  ASSIGNED: "Assigned",
  OUTGOING: "Outgoing",
  NEEDS_REVIEW: "Needs Review",
};

export default function PaymentReceiptsList({
  payment,
}: {
  payment: Pick<
    ReturnType<typeof useCashierPayment>,
    | "requests"
    | "receipts"
    | "selectedRequestId"
    | "setSelectedRequestId"
    | "tab"
    | "setTab"
    | "search"
    | "setSearch"
    | "busyReceiptId"
    | "canManage"
    | "reversalReasons"
    | "setReversalReasons"
    | "complete"
    | "selectedRequest"
    | "visibleReceipts"
    | "assignReceipt"
    | "reverseReceipt"
  >;
}) {
  const {
    requests,
    receipts,
    selectedRequestId,
    setSelectedRequestId,
    tab,
    setTab,
    search,
    setSearch,
    busyReceiptId,
    canManage,
    reversalReasons,
    setReversalReasons,
    complete,
    selectedRequest,
    visibleReceipts,
    assignReceipt,
    reverseReceipt,
  } = payment;
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
        Incoming SMS messages from 898 appear below automatically. Select the payer first, then
        assign a receipt.
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {requests.map((request) => (
          <button
            key={request.id}
            type="button"
            onClick={() => setSelectedRequestId(request.id)}
            className={`rounded-2xl border p-4 text-left ${request.id === selectedRequestId ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:ring-blue-800" : "hover:bg-muted/40"}`}
          >
            <span className="font-semibold">
              {request.payerName} · {request.payerPhone}
            </span>
            <span className="mt-2 block text-sm">
              {request.method} · Paid {money(request.paidAmount)} of {money(request.amount)} ·
              Remaining {money(request.remainingAmount)}
            </span>
            <span
              className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-bold ${request.status === "MATCHED" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"}`}
            >
              {request.status.replaceAll("_", " ")}
            </span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Payment receipts">
        {(Object.keys(tabLabels) as ReceiptTab[]).map((item) => (
          <Button
            key={item}
            type="button"
            variant={tab === item ? "default" : "outline"}
            onClick={() => setTab(item)}
            role="tab"
            aria-selected={tab === item}
          >
            {tabLabels[item]} ({receipts.filter((receipt) => receipt.status === item).length})
          </Button>
        ))}
      </div>
      <Input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search name, number, Tix, table, or payer"
        aria-label="Search receipts"
      />
      <div className="space-y-3">
        {visibleReceipts.length === 0 ? (
          <p className="text-muted-foreground rounded-2xl border border-dashed p-6 text-center text-sm">
            No {tabLabels[tab].toLowerCase()} receipts match.
          </p>
        ) : (
          visibleReceipts.map((receipt) => {
            const over = Boolean(
              selectedRequest &&
              receipt.amount != null &&
              receipt.amount - selectedRequest.remainingAmount > 0.001,
            );
            return (
              <article key={receipt.id} className="rounded-2xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {receipt.counterpartyLabel ?? "Unrecognized SAHAL message"}
                    </p>
                    <p className="text-muted-foreground mt-1 text-sm">
                      Tix {receipt.reference ?? "not found"} ·{" "}
                      {receipt.amount == null ? "Amount not found" : money(receipt.amount)}
                    </p>
                    <p className="mt-1 text-sm">
                      Numbers: {receipt.counterpartyIdentifiers.join(", ") || "none found"}
                    </p>
                    <p className="mt-1 text-sm">
                      {receipt.transactionAt
                        ? new Date(receipt.transactionAt).toLocaleString("en-GB", {
                            timeZone: "Africa/Nairobi",
                          })
                        : "Time not found"}{" "}
                      · Balance{" "}
                      {receipt.providerBalance == null
                        ? "not found"
                        : money(receipt.providerBalance)}
                    </p>
                    {receipt.customerCheckout ? (
                      <p className="bg-muted mt-2 rounded-lg p-2 text-sm">
                        Assigned to customer checkout {receipt.customerCheckout.customerName} (
                        {receipt.customerCheckout.payerPhone}) ·{" "}
                        {money(receipt.customerCheckout.amount)}.
                      </p>
                    ) : null}{" "}
                    {receipt.assignment ? (
                      <p className="bg-muted mt-2 rounded-lg p-2 text-sm">
                        Assigned to {receipt.assignment.payerName} at{" "}
                        {receipt.assignment.table.name} by {receipt.assignedByName ?? "staff"}.
                      </p>
                    ) : null}
                    {receipt.parseError ? (
                      <>
                        <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">
                          {receipt.parseError}
                        </p>
                        <p className="bg-muted mt-2 rounded-lg p-2 text-xs break-words">
                          {receipt.rawMessage}
                        </p>
                      </>
                    ) : null}
                  </div>
                  {tab === "AVAILABLE" ? (
                    <div className="text-right">
                      <Button
                        type="button"
                        disabled={
                          !selectedRequest ||
                          selectedRequest.status === "MATCHED" ||
                          over ||
                          busyReceiptId === receipt.id
                        }
                        onClick={() => void assignReceipt(receipt)}
                      >
                        {busyReceiptId === receipt.id
                          ? "Assigning…"
                          : selectedRequest
                            ? `Assign to ${selectedRequest.payerName}`
                            : "Select a payer"}
                      </Button>
                      {over ? (
                        <p className="mt-2 max-w-52 text-xs font-semibold text-red-700 dark:text-red-300">
                          Receipt is larger than this payer&apos;s remaining amount.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {tab === "ASSIGNED" && canManage ? (
                  <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row">
                    <Input
                      value={reversalReasons[receipt.id] ?? ""}
                      onChange={(event) =>
                        setReversalReasons((current) => ({
                          ...current,
                          [receipt.id]: event.target.value,
                        }))
                      }
                      placeholder="Required reversal reason"
                      aria-label={`Reversal reason for ${receipt.reference}`}
                    />
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={busyReceiptId === receipt.id}
                      onClick={() => void reverseReceipt(receipt)}
                    >
                      Reverse assignment
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </div>
      {complete ? (
        <Button
          type="button"
          onClick={() => window.location.reload()}
          className="w-full rounded-full bg-emerald-700 py-4 text-white hover:bg-emerald-700/90"
        >
          Payment confirmed · return to cashier
        </Button>
      ) : null}
    </div>
  );
}
