"use client";

import { useCashierPayment } from "@/hooks/cashier/useCashierPayment";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import PaymentRequestForm from "./PaymentRequestForm";
import PaymentReceiptsList from "./PaymentReceiptsList";

const money = (value: number) => `$${value.toFixed(2)}`;
export default function CashierPaymentDialog({
  tableId,
  tableName,
  amountDue,
  showEqualSplit,
}: {
  tableId: string;
  tableName: string;
  amountDue: number;
  showEqualSplit: boolean;
}) {
  const payment = useCashierPayment({ tableId, amountDue, showEqualSplit });
  const { open, setOpen, batchKey } = payment;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="bg-primary text-primary-foreground hover:bg-primary/90 min-h-11 w-full rounded-xl">
          Take payment · {money(amountDue)}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto rounded-[2rem] p-6 sm:p-8">
        <DialogHeader>
          <DialogTitle className="text-3xl">Payment for {tableName}</DialogTitle>
          <DialogDescription>
            Choose a provider for each payer, then attach incoming receipts.
          </DialogDescription>
        </DialogHeader>
        {!batchKey ? (
          <PaymentRequestForm
            payment={payment}
            amountDue={amountDue}
            showEqualSplit={showEqualSplit}
          />
        ) : (
          <PaymentReceiptsList payment={payment} />
        )}
      </DialogContent>
    </Dialog>
  );
}
