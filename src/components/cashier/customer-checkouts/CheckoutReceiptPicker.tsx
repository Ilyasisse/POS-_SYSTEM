"use client";
import { Button } from "@/components/ui/button";
import type { useCustomerCheckouts } from "@/hooks/cashier/useCustomerCheckouts";

export default function CheckoutReceiptPicker({
  review,
}: {
  review: Pick<
    ReturnType<typeof useCustomerCheckouts>,
    | "receiptPage"
    | "busy"
    | "setReceiptId"
    | "setConfirmed"
    | "setReceiptPage"
    | "hasMoreReceipts"
    | "receipts"
    | "receiptId"
  >;
}) {
  const {
    receiptPage,
    busy,
    setReceiptId,
    setConfirmed,
    setReceiptPage,
    hasMoreReceipts,
    receipts,
    receiptId,
  } = review;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Unassigned incoming receipts</h2>
      <div className="flex items-center gap-2 text-sm">
        <Button
          variant="outline"
          disabled={receiptPage === 0 || busy}
          onClick={() => {
            setReceiptId("");
            setConfirmed(false);
            setReceiptPage((page) => page - 1);
          }}
        >
          Previous
        </Button>
        <span>Page {receiptPage + 1}</span>
        <Button
          variant="outline"
          disabled={!hasMoreReceipts || busy}
          onClick={() => {
            setReceiptId("");
            setConfirmed(false);
            setReceiptPage((page) => page + 1);
          }}
        >
          Next
        </Button>
      </div>
      {receipts.length === 0 ? (
        <p className="rounded-xl border p-4">
          No unassigned incoming receipts. Check the manager review inbox for malformed messages.
        </p>
      ) : null}
      {receipts.map((receipt) => (
        <label
          key={receipt.id}
          className="bg-card flex cursor-pointer items-start gap-3 rounded-xl border p-4"
        >
          <input
            type="radio"
            name="receipt"
            checked={receiptId === receipt.id}
            onChange={() => {
              setReceiptId(receipt.id);
              setConfirmed(false);
            }}
          />
          <span className="min-w-0">
            <strong>Tix {receipt.providerReference ?? "unknown"}</strong> · $
            {receipt.amount.toFixed(2)}
            <span className="block text-sm">{receipt.counterpartyLabel ?? "Payer unknown"}</span>
            <span className="text-muted-foreground block text-xs">
              Numbers:{" "}
              {Array.isArray(receipt.counterpartyIdentifiers)
                ? receipt.counterpartyIdentifiers.join(", ")
                : "none"}
            </span>
            <span className="text-muted-foreground block text-xs">
              {receipt.transactionAt
                ? new Date(receipt.transactionAt).toLocaleString()
                : "Time unknown"}
            </span>
            <span className="mt-2 block text-xs break-words">{receipt.rawMessage}</span>
          </span>
        </label>
      ))}
    </section>
  );
}
