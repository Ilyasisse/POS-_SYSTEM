"use client";
import { Button } from "@/components/ui/button";
import type { Checkout } from "@/hooks/cashier/useCustomerCheckouts";

export default function CustomerCheckoutCard({
  checkout,
  checkoutId,
  setCheckoutId,
  setConfirmed,
  busy,
  retry,
}: {
  checkout: Checkout;
  checkoutId: string;
  setCheckoutId: (id: string) => void;
  setConfirmed: (confirmed: boolean) => void;
  busy: boolean;
  retry: (checkout: Checkout) => Promise<void>;
}) {
  return (
    <div key={checkout.id} className="bg-card rounded-xl border p-4">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="radio"
          name="checkout"
          checked={checkoutId === checkout.id}
          onChange={() => {
            setCheckoutId(checkout.id);
            setConfirmed(false);
          }}
          disabled={Boolean(checkout.receiptId)}
        />
        <span>
          <strong>{checkout.customerName}</strong> · ${checkout.amount.toFixed(2)}
          <span className="block text-sm">
            {checkout.payerPhone} · {checkout.status.replaceAll("_", " ")}
          </span>
          <span className="text-muted-foreground block text-xs">
            {new Date(checkout.createdAt).toLocaleString()} · {checkout.id}
          </span>
        </span>
      </label>
      {checkout.status === "NEEDS_HELP" ? (
        <Button type="button" className="mt-3" disabled={busy} onClick={() => void retry(checkout)}>
          Retry paid order
        </Button>
      ) : null}
    </div>
  );
}
