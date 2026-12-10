"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useCashierPayment } from "@/hooks/cashier/useCashierPayment";
const money = (value: number) => `$${value.toFixed(2)}`;
import { NativeSelect } from "@/components/ui/native-select";
import { MAX_EQUAL_SPLIT_PEOPLE } from "@/lib/payments/equal-bill-split";

export default function PaymentRequestForm({
  payment,
  amountDue,
  showEqualSplit,
}: {
  payment: Pick<
    ReturnType<typeof useCashierPayment>,
    | "equalSplitCount"
    | "setEqualSplitCount"
    | "lines"
    | "setLines"
    | "payLater"
    | "setPayLater"
    | "error"
    | "submitting"
    | "entered"
    | "remaining"
    | "updateLine"
    | "applyEqualSplit"
    | "startChecks"
  >;
  amountDue: number;
  showEqualSplit: boolean;
}) {
  const {
    equalSplitCount,
    setEqualSplitCount,
    lines,
    setLines,
    payLater,
    setPayLater,
    error,
    submitting,
    entered,
    remaining,
    updateLine,
    applyEqualSplit,
    startChecks,
  } = payment;
  return (
    <div className="space-y-5">
      {showEqualSplit ? (
        <div className="bg-muted/30 rounded-2xl border p-4">
          <p className="font-semibold">Split equally</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Divide the full table balance exactly between each payer.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
            <Input
              aria-label="Number of people sharing the bill"
              type="number"
              min={2}
              max={MAX_EQUAL_SPLIT_PEOPLE}
              step={1}
              value={equalSplitCount}
              onChange={(event) => setEqualSplitCount(event.target.value)}
            />
            <Button type="button" variant="outline" onClick={applyEqualSplit}>
              Create equal shares
            </Button>
          </div>
        </div>
      ) : null}
      <div className="space-y-3">
        {lines.map((line, index) => (
          <div
            key={line.id}
            className="grid gap-2 rounded-2xl border p-3 sm:grid-cols-[8rem_1fr_1fr_7rem_auto]"
          >
            <NativeSelect
              aria-label={`Payer ${index + 1} payment method`}
              value={line.method}
              onChange={(event) => updateLine(line.id, "method", event.target.value)}
            >
              <option value="">Method</option>
              <option value="GOLIS">GOLIS / SAHAL</option>
              <option value="MYCASH">MYCASH</option>
              <option value="Dahabshiil">Dahabshiil</option>
              <option value="OTHER">OTHER</option>
            </NativeSelect>
            <Input
              aria-label={`Payer ${index + 1} name`}
              placeholder="Name"
              value={line.payerName}
              onChange={(event) => updateLine(line.id, "payerName", event.target.value)}
            />
            <Input
              aria-label={`Payer ${index + 1} phone`}
              placeholder="Phone number"
              value={line.payerPhone}
              onChange={(event) => updateLine(line.id, "payerPhone", event.target.value)}
            />
            <Input
              aria-label={`Payer ${index + 1} amount`}
              type="number"
              min="0.01"
              step="0.01"
              value={line.amount}
              onChange={(event) => updateLine(line.id, "amount", event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={lines.length === 1}
              onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}
            >
              Remove
            </Button>
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          setLines((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              payerName: "",
              payerPhone: "",
              amount: remaining ? remaining.toFixed(2) : "",
              method: current.at(-1)?.method ?? "",
            },
          ])
        }
      >
        + Add another payer
      </Button>
      <div
        className={`rounded-2xl border p-4 ${Math.abs(remaining) < 0.001 ? "border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40" : "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/40"}`}
      >
        <div className="flex justify-between">
          <span>Table balance</span>
          <strong>{money(amountDue)}</strong>
        </div>
        <div className="mt-1 flex justify-between">
          <span>Entered payments</span>
          <strong>{money(entered)}</strong>
        </div>
        <div className="mt-1 flex justify-between">
          <span>Remaining</span>
          <strong>{money(remaining)}</strong>
        </div>
      </div>
      {remaining > 0.001 ? (
        <label className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
          <input
            type="checkbox"
            checked={payLater}
            onChange={(event) => setPayLater(event.target.checked)}
            className="mt-1 size-4"
          />
          <span>
            <strong>Pay later</strong>
            <span className="block text-sm text-amber-900 dark:text-amber-300">
              Create a manager alert for the {money(remaining)} balance.
            </span>
          </span>
        </label>
      ) : null}
      {error ? (
        <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        onClick={startChecks}
        disabled={
          submitting || entered <= 0 || entered > amountDue || (remaining > 0.001 && !payLater)
        }
        className="bg-primary text-primary-foreground w-full rounded-full py-4"
      >
        {submitting ? "Starting…" : "Start payment check"}
      </Button>
    </div>
  );
}
