"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { splitBillEqually } from "@/lib/payments/equal-bill-split";

export type Line = {
  id: string;
  payerName: string;
  payerPhone: string;
  amount: string;
  method: string;
};
export type RequestLine = {
  id: string;
  payerName: string;
  payerPhone: string;
  amount: number;
  method: string;
  paidAmount: number;
  remainingAmount: number;
  status: string;
};
export type Receipt = {
  id: string;
  reference: string | null;
  direction: "INCOMING" | "OUTGOING" | "UNKNOWN";
  status: "AVAILABLE" | "ASSIGNED" | "OUTGOING" | "NEEDS_REVIEW";
  amount: number | null;
  counterpartyLabel: string | null;
  counterpartyIdentifiers: string[];
  transactionAt: string | null;
  providerBalance: number | null;
  parseError: string | null;
  assignedByName: string | null;
  rawMessage: string;
  customerCheckout: {
    id: string;
    customerName: string;
    payerPhone: string;
    amount: number;
  } | null;
  assignment: {
    paymentRequestId: string;
    payerName: string;
    payerPhone: string;
    expectedAmount: number;
    table: { id: string; name: string };
  } | null;
};
export type ReceiptTab = "AVAILABLE" | "ASSIGNED" | "OUTGOING" | "NEEDS_REVIEW";

const money = (value: number) => `$${value.toFixed(2)}`;

export function useCashierPayment({
  tableId,
  amountDue,
  showEqualSplit,
}: {
  tableId: string;
  amountDue: number;
  showEqualSplit: boolean;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [equalSplitCount, setEqualSplitCount] = useState("2");
  const [lines, setLines] = useState<Line[]>([
    {
      id: crypto.randomUUID(),
      payerName: "",
      payerPhone: "",
      amount: amountDue.toFixed(2),
      method: "",
    },
  ]);
  const [payLater, setPayLater] = useState(false);
  const [batchKey, setBatchKey] = useState("");
  const [requests, setRequests] = useState<RequestLine[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [selectedRequestId, setSelectedRequestId] = useState("");
  const [tab, setTab] = useState<ReceiptTab>("AVAILABLE");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyReceiptId, setBusyReceiptId] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [reversalReasons, setReversalReasons] = useState<Record<string, string>>({});

  const entered = useMemo(
    () => lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0),
    [lines],
  );
  const remaining = Math.max(0, amountDue - entered);
  const complete = requests.length > 0 && requests.every((item) => item.status === "MATCHED");
  const selectedRequest = requests.find((item) => item.id === selectedRequestId) ?? null;

  const refresh = useCallback(async () => {
    const calls: Promise<Response>[] = [
      fetch("/api/cashier/payment-receipts", { cache: "no-store" }),
    ];
    if (batchKey)
      calls.push(
        fetch(`/api/cashier/payment-requests?batchKey=${encodeURIComponent(batchKey)}`, {
          cache: "no-store",
        }),
      );
    const [receiptResponse, requestResponse] = await Promise.all(calls);
    if (receiptResponse.ok) {
      const data = await receiptResponse.json();
      setReceipts(data.receipts ?? []);
      setCanManage(data.canManage === true);
    }
    if (requestResponse?.ok) {
      const data = await requestResponse.json();
      setRequests(data.requests ?? []);
    }
  }, [batchKey]);

  useEffect(() => {
    if (!open || !batchKey) return;
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [batchKey, open, refresh]);

  const visibleReceipts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return receipts.filter(
      (receipt) =>
        receipt.status === tab &&
        (!term ||
          [
            receipt.reference,
            receipt.counterpartyLabel,
            ...receipt.counterpartyIdentifiers,
            receipt.assignment?.payerName,
            receipt.assignment?.table.name,
          ].some((value) => value?.toLowerCase().includes(term))),
    );
  }, [receipts, search, tab]);

  function updateLine(id: string, field: keyof Omit<Line, "id">, value: string) {
    setLines((current) =>
      current.map((line) => (line.id === id ? { ...line, [field]: value } : line)),
    );
  }

  function applyEqualSplit() {
    if (!showEqualSplit) return;
    try {
      const amounts = splitBillEqually(amountDue, Number(equalSplitCount));
      setLines(
        amounts.map((amount) => ({
          id: crypto.randomUUID(),
          payerName: "",
          payerPhone: "",
          amount: amount.toFixed(2),
          method: "",
        })),
      );
      setPayLater(false);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not split the bill.");
    }
  }

  async function startChecks() {
    setError("");
    if (lines.some((line) => !line.method)) {
      return setError("Select a payment method for every payer.");
    }
    const key = crypto.randomUUID();
    setSubmitting(true);
    try {
      const response = await fetch("/api/cashier/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchKey: key,
          tableId,
          payLater,
          lines: lines.map((line) => ({
            payerName: line.payerName,
            payerPhone: line.payerPhone,
            amount: Number(line.amount),
            method: line.method,
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start payment checks.");
      setBatchKey(key);
      setRequests(
        (data.requests ?? []).map((item: RequestLine) => ({
          ...item,
          paidAmount: 0,
          remainingAmount: item.amount,
        })),
      );
      setSelectedRequestId(data.requests?.[0]?.id ?? "");
      toast({
        tone: "success",
        description: "Payment rows are ready. Choose an incoming SAHAL receipt.",
      });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not start payment checks.";
      setError(message);
      toast({ tone: "error", description: message });
    } finally {
      setSubmitting(false);
    }
  }

  async function assignReceipt(receipt: Receipt) {
    if (!selectedRequest) return;
    setBusyReceiptId(receipt.id);
    try {
      const response = await fetch(`/api/cashier/payment-receipts/${receipt.id}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentRequestId: selectedRequest.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not assign this receipt.");
      toast({
        tone: "success",
        description: `${money(receipt.amount ?? 0)} assigned to ${selectedRequest.payerName}.`,
      });
      await refresh();
    } catch (reason) {
      toast({
        tone: "error",
        description: reason instanceof Error ? reason.message : "Could not assign this receipt.",
      });
    } finally {
      setBusyReceiptId("");
    }
  }

  async function reverseReceipt(receipt: Receipt) {
    const reason = reversalReasons[receipt.id]?.trim();
    if (!reason)
      return void toast({
        tone: "warning",
        description: "Enter a reason before reversing the assignment.",
      });
    setBusyReceiptId(receipt.id);
    try {
      const response = await fetch(`/api/manager/payment-receipts/${receipt.id}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not reverse this assignment.");
      setReversalReasons((current) => ({ ...current, [receipt.id]: "" }));
      toast({
        tone: "success",
        description: "Receipt assignment reversed and recorded in the audit log.",
      });
      await refresh();
    } catch (reasonValue) {
      toast({
        tone: "error",
        description:
          reasonValue instanceof Error ? reasonValue.message : "Could not reverse this assignment.",
      });
    } finally {
      setBusyReceiptId("");
    }
  }

  return {
    open,
    setOpen,
    equalSplitCount,
    setEqualSplitCount,
    lines,
    setLines,
    payLater,
    setPayLater,
    batchKey,
    requests,
    receipts,
    selectedRequestId,
    setSelectedRequestId,
    tab,
    setTab,
    search,
    setSearch,
    error,
    submitting,
    busyReceiptId,
    canManage,
    reversalReasons,
    setReversalReasons,
    entered,
    remaining,
    complete,
    selectedRequest,
    visibleReceipts,
    updateLine,
    applyEqualSplit,
    startChecks,
    assignReceipt,
    reverseReceipt,
  };
}
