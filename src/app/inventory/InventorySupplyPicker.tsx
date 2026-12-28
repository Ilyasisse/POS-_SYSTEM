"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { displayFont } from "@/components/customer/customer-order-styles";
import { Button } from "@/components/ui/button";
import SupplyCatalog, { type CatalogSupply } from "@/components/inventory/SupplyCatalog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { takeSupplyInventory } from "./actions";

type Supply = CatalogSupply & {
  stockUnit: string;
  step: string;
  quickWithdrawalAmounts: string[];
};

const reviewDescription = "Review the quantity to withdraw.";
const reviewHeaderClass =
  "bg-[linear-gradient(145deg,#20140f_0%,#4a281a_42%,#8c5b34_100%)] p-5 text-white dark:bg-none dark:bg-secondary";

export default function InventorySupplyPicker({
  supplies,
  canTake,
  takeSupply,
  movementDate,
}: {
  movementDate: string;
  supplies: Supply[];
  canTake: boolean;
  takeSupply: typeof takeSupplyInventory;
}) {
  const { toast } = useToast();
  const requestInFlight = useRef(false);
  const [selection, setSelection] = useState<Pick<Supply, "id" | "stockUnit"> | null>(null);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [quantityError, setQuantityError] = useState("");
  const [dateError, setDateError] = useState("");
  const [pending, startTransition] = useTransition();

  const selected = supplies.find(
    (supply) => supply.id === selection?.id && supply.stockUnit === selection.stockUnit,
  );
  const stockQty = Number(selected?.stockQty ?? 0);
  const canSubmit =
    canTake &&
    selected?.hasUnitMapping &&
    (selected.stockQty === null || stockQty >= Number(selected.step));

  function selectSupply(supply: Supply | null) {
    if (requestInFlight.current || selected?.id === supply?.id) return;
    setSelection(supply ? { id: supply.id, stockUnit: supply.stockUnit } : null);
    setQuantity(supply && (supply.stockQty === null || Number(supply.stockQty) >= 1) ? "1" : "");
    setNote("");
    setQuantityError("");
    setDateError("");
  }

  function editQuantity(value: string) {
    setQuantity(value);
    setQuantityError("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current || !canSubmit) return;

    const form = event.currentTarget;
    const quantityInput = form.elements.namedItem("quantity") as HTMLInputElement;
    const { validity } = quantityInput;
    if (!validity.valid) {
      if (validity.rangeOverflow) {
        setQuantityError("Enter a quantity within the available stock.");
      } else if (validity.stepMismatch) {
        setQuantityError("Enter a quantity in increments of " + quantityInput.step + ".");
      } else {
        setQuantityError("Enter a quantity greater than zero.");
      }
      quantityInput.focus();
      return;
    }

    const data = new FormData(form);
    data.set("movementId", crypto.randomUUID());
    requestInFlight.current = true;
    startTransition(async () => {
      try {
        const result = await takeSupply(data);
        if (!result.ok) {
          if (result.field === "quantity") {
            setQuantityError(result.error);
          } else if (result.field === "movementDate") {
            setDateError(result.error);
          } else {
            toast({ tone: "error", description: result.error });
          }
          return;
        }

        setSelection(null);
        setQuantity("");
        setNote("");
        toast({
          tone: "success",
          title: "Supply taken",
          description:
            result.email === "sent"
              ? "Stock updated and the low-stock email was sent."
              : "Withdrawal recorded.",
        });
        if (result.email === "failed" || result.email === "skipped") {
          toast({
            tone: "warning",
            title: "Low-stock email unavailable",
            description: "Ask an admin to check the inventory email settings.",
          });
        }
      } catch {
        toast({
          tone: "error",
          description: "Could not confirm the withdrawal. Check Recent Taken before trying again.",
        });
      } finally {
        requestInFlight.current = false;
      }
    });
  }

  const review = selected ? (
    <SupplyReviewForm
      movementDate={movementDate}
      dateError={dateError}
      selected={selected}
      quantity={quantity}
      note={note}
      quantityError={quantityError}
      pending={pending}
      onQuantityChange={editQuantity}
      onNoteChange={setNote}
      onRemove={() => selectSupply(null)}
      onSubmit={submit}
    />
  ) : (
    <p className="border-border text-muted-foreground m-5 rounded-2xl border border-dashed p-6 text-center text-sm">
      Select a supply to enter the quantity and note.
    </p>
  );

  return (
    <div
      className={cn(
        "grid items-start gap-4",
        canTake && "lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_25rem]",
      )}
    >
      <SupplyCatalog
        supplies={supplies}
        selectedId={selected?.id ?? null}
        pending={pending}
        onSelect={canTake ? selectSupply : undefined}
        canSelect={(supply) =>
          supply.status !== "OUT" &&
          supply.hasUnitMapping &&
          (supply.stockQty === null || Number(supply.stockQty) >= Number(supply.step))
        }
      />

      {canTake ? (
        <aside
          aria-label="Supply selection"
          className="border-border bg-card hidden overflow-hidden rounded-3xl border shadow-[0_22px_65px_rgba(44,28,17,0.14)] lg:sticky lg:top-20 lg:block"
        >
          <div className={reviewHeaderClass}>
            <h2 className="text-3xl" style={{ fontFamily: displayFont }}>
              Supply selection
            </h2>
            <p className="mt-1 text-sm text-white/80">{reviewDescription}</p>
          </div>
          {review}
        </aside>
      ) : null}
    </div>
  );
}

function SupplyReviewForm({
  movementDate,
  dateError,
  selected,
  quantity,
  note,
  quantityError,
  pending,
  onQuantityChange,
  onNoteChange,
  onRemove,
  onSubmit: submit,
}: {
  movementDate: string;
  dateError: string;
  selected: Supply;
  quantity: string;
  note: string;
  quantityError: string;
  pending: boolean;
  onQuantityChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onRemove: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const quantityId = useId();
  const quantityRef = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const stockQty = Number(selected.stockQty);
  const numericQuantity = Number(quantity);
  const canSubmit =
    selected.hasUnitMapping && (selected.stockQty === null || stockQty >= Number(selected.step));

  function stepQuantity(delta: number) {
    const input = quantityRef.current;
    if (!input) return;
    input.stepUp(Math.round(delta / Number(selected.step)));
    onQuantityChange(input.value);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4 p-4 sm:p-5">
      <input type="hidden" name="movementDate" value={movementDate} />
      <p className="text-muted-foreground text-sm">Withdrawal date: {movementDate}</p>
      {dateError ? (
        <p role="alert" className="text-destructive text-sm">
          {dateError}
        </p>
      ) : null}
      <input type="hidden" name="supplyId" value={selected.id} />
      <input type="hidden" name="stockUnit" value={selected.stockUnit} />
      <div className="border-border bg-muted/30 rounded-2xl border p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold wrap-break-word">{selected.name}</h3>
            <p className="text-muted-foreground text-sm">
              {selected.stockQty === null ? "Not tracked" : selected.stockQtyLabel + " on hand"}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="shrink-0 rounded-full"
            disabled={pending}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>

        <label htmlFor={quantityId} className="mt-4 block text-sm font-semibold">
          Quantity ({selected.unit})
        </label>
        <div className="border-border bg-card mt-1 flex items-center gap-1 rounded-full border p-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Decrease quantity"
            className="shrink-0 rounded-full"
            disabled={pending || !canSubmit || numericQuantity - 1 < Number(selected.step)}
            onClick={() => stepQuantity(-1)}
          >
            <Minus />
          </Button>
          <Input
            ref={quantityRef}
            id={quantityId}
            name="quantity"
            type="number"
            inputMode={selected.step === "1" ? "numeric" : "decimal"}
            min={selected.step}
            max={selected.stockQty ?? undefined}
            step={selected.step}
            placeholder="0"
            required
            value={quantity}
            disabled={pending || !canSubmit}
            aria-invalid={Boolean(quantityError)}
            aria-describedby={quantityError ? quantityId + "-error" : undefined}
            onChange={(event) => onQuantityChange(event.target.value)}
            className="min-w-0 rounded-full text-center tabular-nums"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Increase quantity"
            className="shrink-0 rounded-full"
            disabled={
              pending ||
              !canSubmit ||
              (selected.stockQty !== null && numericQuantity + 1 > stockQty)
            }
            onClick={() => stepQuantity(1)}
          >
            <Plus />
          </Button>
        </div>
        {selected.quickWithdrawalAmounts.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {selected.quickWithdrawalAmounts.map((amount) => (
              <Button
                key={amount}
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  pending || !canSubmit || (selected.stockQty !== null && Number(amount) > stockQty)
                }
                onClick={() => onQuantityChange(amount)}
              >
                {amount} {selected.unit}
              </Button>
            ))}
          </div>
        )}
        {quantityError ? (
          <p id={quantityId + "-error"} role="alert" className="text-destructive mt-2 text-sm">
            {quantityError}
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor={noteId} className="block text-sm font-semibold">
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </label>
        <Input
          id={noteId}
          name="note"
          className="mt-1"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          disabled={pending || !canSubmit}
        />
      </div>
      <Button type="submit" className="h-11 w-full rounded-full" disabled={pending || !canSubmit}>
        {pending ? "Recording…" : "Take out"}
      </Button>
    </form>
  );
}
