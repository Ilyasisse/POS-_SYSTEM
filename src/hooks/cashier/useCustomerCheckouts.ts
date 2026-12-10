"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/toast";

export type Checkout = {
  id: string;
  customerName: string;
  payerPhone: string;
  amount: number;
  status: string;
  receiptId: string | null;
  createdAt: string;
  expiresAt: string;
};
export type Receipt = {
  id: string;
  amount: number;
  providerReference: string | null;
  counterpartyLabel: string | null;
  counterpartyIdentifiers: unknown;
  rawMessage: string;
  transactionAt: string | null;
};

export function useCustomerCheckouts() {
  const { toast } = useToast();
  const [checkouts, setCheckouts] = useState<Checkout[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [checkoutId, setCheckoutId] = useState("");
  const [receiptId, setReceiptId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [checkoutPage, setCheckoutPage] = useState(0);
  const [receiptPage, setReceiptPage] = useState(0);
  const [hasMoreCheckouts, setHasMoreCheckouts] = useState(false);
  const [hasMoreReceipts, setHasMoreReceipts] = useState(false);
  const [checkedAt, setCheckedAt] = useState(0);
  const [reason, setReason] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/cashier/customer-checkouts?checkoutPage=${checkoutPage}&receiptPage=${receiptPage}`,
        {
          cache: "no-store",
        },
      );
      if (!response.ok) throw new Error("Could not load customer payments.");
      const data = (await response.json()) as {
        hasMoreCheckouts: boolean;
        hasMoreReceipts: boolean;
        canManage: boolean;
        checkouts: Checkout[];
        receipts: Receipt[];
      };
      setCheckedAt(Date.now());
      setCanManage(data.canManage);
      setHasMoreCheckouts(data.hasMoreCheckouts);
      setHasMoreReceipts(data.hasMoreReceipts);
      setCheckouts(data.checkouts);
      setReceipts(data.receipts);
    } catch (error) {
      toast({
        tone: "error",
        description: error instanceof Error ? error.message : "Could not load customer payments.",
      });
    }
  }, [toast, checkoutPage, receiptPage]);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 5000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [refresh]);

  const selectedCheckout = checkouts.find((checkout) => checkout.id === checkoutId);
  const selectedReceipt = receipts.find((receipt) => receipt.id === receiptId);
  const amountMatches = Boolean(
    selectedCheckout &&
    selectedReceipt &&
    Math.round(selectedCheckout.amount * 100) === Math.round(selectedReceipt.amount * 100),
  );

  async function submit() {
    if (
      !selectedCheckout ||
      !selectedReceipt ||
      !confirmed ||
      !amountMatches ||
      reason.trim().length < 5
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(
        `/api/cashier/customer-checkouts/${encodeURIComponent(selectedCheckout.id)}/assign`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receiptId: selectedReceipt.id, reason }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not assign receipt.");
      toast({
        tone: "success",
        description: "Receipt assigned to customer checkout.",
      });
      setCheckoutId("");
      setReceiptId("");
      setConfirmed(false);
      await refresh();
    } catch (error) {
      toast({
        tone: "error",
        description: error instanceof Error ? error.message : "Could not assign receipt.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function retry(checkout: Checkout) {
    setBusy(true);
    try {
      const response = await fetch(
        `/api/cashier/customer-checkouts/${encodeURIComponent(checkout.id)}/retry`,
        { method: "POST" },
      );
      const data = (await response.json()) as { ok?: boolean };
      if (!response.ok || !data.ok)
        throw new Error(
          "Order still needs staff help. Check payment cashier configuration and logs.",
        );
      toast({
        tone: "success",
        description: "Paid order sent to the kitchen.",
      });
      await refresh();
    } catch (error) {
      toast({
        tone: "error",
        description: error instanceof Error ? error.message : "Could not finish order.",
      });
    } finally {
      setBusy(false);
    }
  }

  return {
    checkouts,
    receipts,
    checkoutId,
    setCheckoutId,
    receiptId,
    setReceiptId,
    confirmed,
    setConfirmed,
    checkoutPage,
    setCheckoutPage,
    receiptPage,
    setReceiptPage,
    hasMoreCheckouts,
    hasMoreReceipts,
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
  };
}
