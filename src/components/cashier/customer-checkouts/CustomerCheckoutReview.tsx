"use client";

import { useCustomerCheckouts } from "@/hooks/cashier/useCustomerCheckouts";
import Link from "next/link";
import CheckoutReceiptPicker from "./CheckoutReceiptPicker";
import CustomerCheckoutCard from "./CustomerCheckoutCard";
import { customerPaymentNameMatches, normalizeSomaliPhone } from "@/lib/payments/customer-ussd";
import { Button } from "@/components/ui/button";

export default function CustomerCheckoutReview({ admin = false }: { admin?: boolean }) {
  const review = useCustomerCheckouts();
  const {
    checkouts,
    checkoutId,
    setCheckoutId,
    confirmed,
    setConfirmed,
    checkoutPage,
    setCheckoutPage,
    hasMoreCheckouts,
    checkedAt,
    reason,
    setReason,
    canManage,
    busy,
    selectedCheckout,
    selectedReceipt,
    amountMatches,
    submit,
    retry,
  } = review;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Customer payment review</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Compare the SMS reference, payer, amount, and time before assigning a receipt.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link prefetch={false} href={admin ? "/admin" : "/cashier"}>
            Back to workspace
          </Link>
        </Button>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Customer checkouts</h2>
          <div className="flex items-center gap-2 text-sm">
            <Button
              variant="outline"
              disabled={checkoutPage === 0 || busy}
              onClick={() => {
                setCheckoutId("");
                setConfirmed(false);
                setCheckoutPage((page) => page - 1);
              }}
            >
              Previous
            </Button>
            <span>Page {checkoutPage + 1}</span>
            <Button
              variant="outline"
              disabled={!hasMoreCheckouts || busy}
              onClick={() => {
                setCheckoutId("");
                setConfirmed(false);
                setCheckoutPage((page) => page + 1);
              }}
            >
              Next
            </Button>
          </div>
          {checkouts.length === 0 ? (
            <p className="rounded-xl border p-4">No pending customer checkouts.</p>
          ) : null}
          {checkouts.map((checkout) => (
            <CustomerCheckoutCard
              key={checkout.id}
              checkout={checkout}
              checkoutId={checkoutId}
              setCheckoutId={setCheckoutId}
              setConfirmed={setConfirmed}
              busy={busy}
              retry={retry}
            />
          ))}
        </section>
        <CheckoutReceiptPicker review={review} />
      </div>
      {selectedCheckout && selectedReceipt ? (
        <section className="bg-card rounded-xl border p-4">
          <p className="font-semibold">
            {amountMatches ? "Amounts match" : "Amounts differ — choose another receipt"}
          </p>
          <p className="mt-2 text-sm">
            Name:{" "}
            {customerPaymentNameMatches(
              selectedCheckout.customerName,
              selectedReceipt.counterpartyLabel,
            )
              ? "at least two words match"
              : "fewer than two words match — manager review required"}
            . Phone:{" "}
            {Array.isArray(selectedReceipt.counterpartyIdentifiers) &&
            selectedReceipt.counterpartyIdentifiers.some(
              (value) =>
                typeof value === "string" &&
                normalizeSomaliPhone(value) === selectedCheckout.payerPhone,
            )
              ? "matches"
              : "differs — manager review required"}
            . Window:{" "}
            {selectedReceipt.transactionAt &&
            new Date(selectedReceipt.transactionAt) <= new Date(selectedCheckout.expiresAt) &&
            checkedAt <= new Date(selectedCheckout.expiresAt).getTime()
              ? "within 15 minutes"
              : "expired — manager review required"}
            .
          </p>
          <label className="mt-3 block text-sm">
            Review reason (required)
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="bg-background mt-1 block w-full rounded-lg border p-3"
              placeholder="Explain the evidence used to verify this payment"
            />
          </label>
          {canManage ? (
            <p className="text-muted-foreground mt-2 text-xs">
              Admin/manager review can resolve name, phone, or time exceptions. Amount and receipt
              uniqueness are always enforced.
            </p>
          ) : null}
          <label className="mt-3 flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              I checked the SMS reference, payer, amount, and time for this customer checkout.
            </span>
          </label>
          <Button
            type="button"
            className="mt-4"
            disabled={!confirmed || !amountMatches || reason.trim().length < 5 || busy}
            onClick={() => void submit()}
          >
            Assign receipt and finish paid order
          </Button>
        </section>
      ) : null}
    </main>
  );
}
