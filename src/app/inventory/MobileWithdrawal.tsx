"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, Minus, Package, Plus } from "lucide-react";
import SupplyPhoto from "@/components/inventory/SupplyPhoto";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { TakeSupplyResult } from "./actions";
import {
  steppedWithdrawal,
  withdrawalPresets,
  withdrawalPreview,
  type MobileSupply,
} from "./mobile-inventory-data";

export default function MobileWithdrawal({
  supply,
  canSubmit,
  date,
  today,
  onBack,
  takeSupply,
  onSuccess,
  onCheckHistory,
}: {
  supply: MobileSupply;
  canSubmit: boolean;
  date: string;
  today: string;
  onBack: () => void;
  takeSupply: (data: FormData) => Promise<TakeSupplyResult>;
  onSuccess: (confirmed: Extract<TakeSupplyResult, { ok: true }>["confirmed"]) => void;
  onCheckHistory: () => void;
}) {
  const { toast } = useToast();
  const [quantity, setQuantity] = useState("");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [formError, setFormError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const quantityInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const preview = withdrawalPreview(supply, quantity);
  const invalid = fieldError || (quantity ? preview.error : "");
  const previous = steppedWithdrawal(supply, quantity, -1);
  const next = steppedWithdrawal(supply, quantity, 1);

  function changeQuantity(value: string) {
    setQuantity(value);
    setFieldError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || uncertain || !canSubmit || preview.error) return;

    const data = new FormData(event.currentTarget);
    data.set("movementId", crypto.randomUUID());
    inFlight.current = true;
    setPending(true);
    setFieldError("");
    setFormError("");
    try {
      const result = await takeSupply(data);
      if (!result.ok) {
        if (result.field === "quantity") {
          setFieldError(result.error);
          requestAnimationFrame(() => quantityInput.current?.focus());
        } else {
          setUncertain(result.uncertain === true);
          setFormError(result.error);
        }
        return;
      }

      if (result.email === "failed" || result.email === "skipped") {
        toast({
          tone: "warning",
          title: "Low-stock email unavailable",
          description: "Ask an admin to check the inventory email settings.",
        });
      }
      onSuccess(result.confirmed);
    } catch {
      setUncertain(true);
      setFormError(
        "Could not confirm the withdrawal. Check Recent withdrawals for this date before trying again.",
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-h-dvh flex-col gap-4">
      <header className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 pt-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Back to inventory"
          onClick={onBack}
          disabled={pending}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h1
          data-inventory-heading
          tabIndex={-1}
          className="text-center text-xl font-bold wrap-anywhere"
        >
          Take {supply.name}
        </h1>
      </header>

      <div className="space-y-4">
        <div>
          <SupplyPhoto
            supplyId={supply.id}
            imageKey={supply.imageKey}
            sizes="(max-width: 640px) calc(100vw - 24px), 552px"
            className="rounded-xl"
            eager
          />
          <p className="mt-2 font-semibold wrap-anywhere">{supply.name}</p>
          <p className="text-muted-foreground text-sm">{supply.stockQtyLabel} available</p>
          {date !== today && (
            <p className="text-muted-foreground mt-1 text-sm">
              Recording date <time dateTime={date}>{date}</time>
            </p>
          )}
        </div>
        <input type="hidden" name="supplyId" value={supply.id} />
        <input type="hidden" name="stockUnit" value={supply.stockUnit} />
        <input type="hidden" name="movementDate" value={date} />

        <fieldset disabled={pending || uncertain || !canSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-semibold" htmlFor="mobile-withdrawal-quantity">
              Withdrawal quantity
            </label>
            <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11"
                aria-label="Decrease quantity"
                disabled={!quantity || previous === quantity}
                onClick={() => changeQuantity(previous)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <div className="border-input bg-card focus-within:ring-ring flex min-w-0 items-center rounded-xl border pr-2 focus-within:ring-2">
                <Input
                  ref={quantityInput}
                  id="mobile-withdrawal-quantity"
                  name="quantity"
                  type="text"
                  inputMode={supply.canonicalUnit === "PIECE" ? "numeric" : "decimal"}
                  required
                  value={quantity}
                  onChange={(event) => changeQuantity(event.target.value.replace(",", "."))}
                  aria-invalid={!!invalid}
                  aria-describedby={
                    invalid
                      ? "mobile-withdrawal-error mobile-withdrawal-unit"
                      : "mobile-withdrawal-unit"
                  }
                  className="h-11 min-w-0 border-0 bg-transparent text-center text-lg font-bold shadow-none focus-visible:ring-0 dark:bg-transparent"
                />
                <span
                  id="mobile-withdrawal-unit"
                  className="text-muted-foreground max-w-[50%] text-sm wrap-anywhere"
                >
                  {supply.unit}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11"
                aria-label="Increase quantity"
                disabled={next === quantity}
                onClick={() => changeQuantity(next)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
            {invalid && (
              <p id="mobile-withdrawal-error" role="alert" className="text-destructive text-sm">
                {invalid}
              </p>
            )}
            <div role="group" aria-label="Quick quantities" className="grid grid-cols-3 gap-2">
              {withdrawalPresets(supply).map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant="outline"
                  aria-pressed={quantity === preset}
                  disabled={!!withdrawalPreview(supply, preset).error}
                  onClick={() => changeQuantity(preset)}
                  className="h-auto min-h-11 min-w-0 px-1 text-center wrap-anywhere whitespace-normal aria-pressed:bg-amber-300 aria-pressed:text-neutral-950"
                >
                  {preset} {supply.unit}
                </Button>
              ))}
            </div>
          </div>
          <label className="grid gap-2 text-sm font-medium">
            Note (optional)
            <Input name="note" className="bg-card min-h-11 text-base" />
          </label>
        </fieldset>

        <output
          aria-live="polite"
          className="bg-muted grid grid-cols-[auto_minmax(0,1fr)_minmax(0,45%)] items-center gap-2 rounded-xl p-3 text-sm"
        >
          <Package aria-hidden="true" className="size-5 text-amber-800 dark:text-amber-300" />
          <span>Remaining after withdrawal</span>
          <strong className="text-right wrap-anywhere">
            {preview.remaining === undefined ? "—" : preview.remaining + " " + supply.unit}
          </strong>
        </output>
        {!canSubmit && (
          <p role="alert" className="text-destructive text-sm">
            This supply is no longer available for withdrawal.
          </p>
        )}
        {formError && (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        )}
        {uncertain && (
          <Button type="button" variant="outline" onClick={onCheckHistory}>
            Check recent withdrawals
          </Button>
        )}
      </div>

      <div className="bg-background/95 sticky bottom-0 mt-auto pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button
          type="submit"
          disabled={pending || uncertain || !canSubmit || !!preview.error || !!fieldError}
          className="min-h-11 w-full rounded-xl bg-amber-400 font-bold text-neutral-950 hover:bg-amber-300"
        >
          <Check aria-hidden="true" />
          {pending ? "Confirming…" : "Confirm withdrawal"}
        </Button>
      </div>
    </form>
  );
}
