"use client";

import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { Minus, Plus } from "lucide-react";
import { displayFont } from "@/components/customer/customer-order-styles";
import { Button } from "@/components/ui/button";
import SupplyCatalog, { type CatalogSupply } from "@/components/inventory/SupplyCatalog";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { takeSuppliesInventory } from "./actions";

type Supply = CatalogSupply & { stockUnit: string; step: string };
type Selection = { supply: Supply; quantity: string };
type ReviewSelection = Selection & { error: string; unavailable: boolean };

const reviewDescription = "Set a quantity for each supply and take them out together.";
const reviewHeaderClass =
  "bg-[linear-gradient(145deg,#20140f_0%,#4a281a_42%,#8c5b34_100%)] p-5 text-white dark:bg-none dark:bg-secondary";
const desktopQuery = "(min-width: 1024px)";
function subscribeToDesktop(callback: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export default function InventorySupplyPicker({
  supplies,
  canTake,
  takeSupplies,
  movementDate,
}: {
  movementDate: string;
  supplies: Supply[];
  canTake: boolean;
  takeSupplies: typeof takeSuppliesInventory;
}) {
  const { toast } = useToast();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const requestInFlight = useRef(false);
  const isDesktop = useSyncExternalStore(
    subscribeToDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => true,
  );
  const [selections, setSelections] = useState<Selection[]>([]);
  const [note, setNote] = useState("");
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [dateError, setDateError] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const suppliesById = new Map(supplies.map((supply) => [supply.id, supply]));
  const selected: ReviewSelection[] = selections.map(({ supply, quantity }) => {
    const current = suppliesById.get(supply.id);
    const availabilityError = !current
      ? "This supply is no longer available. Remove it to continue."
      : current.stockUnit !== supply.stockUnit
        ? "The stock unit changed. Remove and select this supply again."
        : !current.hasUnitMapping
          ? "Ask an admin to configure this supply's unit."
          : Number(current.stockQty) <= 0
            ? "This supply is out of stock. Remove it to continue."
            : "";
    return {
      supply: current?.stockUnit === supply.stockUnit ? current : supply,
      quantity,
      error: availabilityError || itemErrors[supply.id] || "",
      unavailable: Boolean(availabilityError),
    };
  });
  const canSubmit = canTake && selected.length > 0 && selected.every((item) => !item.unavailable);

  function clearItemError(id: string) {
    setItemErrors((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  function removeSupply(id: string) {
    if (requestInFlight.current) return;
    setSelections((previous) => previous.filter((item) => item.supply.id !== id));
    clearItemError(id);
  }

  function selectSupply(supply: Supply) {
    if (requestInFlight.current) return;
    setSelections((previous) =>
      previous.some((item) => item.supply.id === supply.id)
        ? previous.filter((item) => item.supply.id !== supply.id)
        : [...previous, { supply, quantity: Number(supply.stockQty) >= 1 ? "1" : "" }],
    );
    clearItemError(supply.id);
  }

  function editQuantity(id: string, value: string) {
    if (requestInFlight.current) return;
    setSelections((previous) =>
      previous.map((item) => (item.supply.id === id ? { ...item, quantity: value } : item)),
    );
    clearItemError(id);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current || !canSubmit) return;
    const form = event.currentTarget;
    const errors: Record<string, string> = {};
    let firstInvalid: HTMLInputElement | undefined;
    for (const { supply } of selected) {
      const input = form.elements.namedItem("quantity:" + supply.id) as HTMLInputElement;
      if (!input.validity.valid) {
        errors[supply.id] = input.validity.rangeOverflow
          ? "Enter a quantity within the available stock."
          : input.validity.stepMismatch
            ? "Enter a quantity in increments of " + input.step + "."
            : "Enter a quantity greater than zero.";
        firstInvalid ??= input;
      }
    }
    setItemErrors(errors);
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    const data = new FormData(form);
    data.set(
      "items",
      JSON.stringify(
        selected.map(({ supply, quantity }) => ({
          supplyId: supply.id,
          stockUnit: supply.stockUnit,
          quantity,
        })),
      ),
    );
    requestInFlight.current = true;
    startTransition(async () => {
      try {
        const result = await takeSupplies(data);
        if (!result.ok) {
          if (result.field === "movementDate") {
            setDateError(result.error);
          } else if (result.supplyId) {
            setItemErrors({ [result.supplyId]: result.error });
            (
              form.elements.namedItem("quantity:" + result.supplyId) as HTMLInputElement | null
            )?.focus();
          } else {
            toast({ tone: "error", description: result.error });
          }
          return;
        }
        setSelections([]);
        setNote("");
        setItemErrors({});
        setDateError("");
        setSheetOpen(false);
        toast({
          tone: "success",
          title: selected.length === 1 ? "Supply taken" : selected.length + " supplies taken",
          description:
            result.email === "sent"
              ? "Stock updated and the low-stock email was sent."
              : "Stock updated.",
        });
        if (result.refreshFailed) {
          toast({
            tone: "warning",
            title: "Withdrawal saved",
            description: "Refresh the page to see the updated stock levels.",
            action: { label: "Refresh", onClick: () => window.location.reload() },
          });
        }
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

  const review = selected.length ? (
    <SupplyReviewForm
      movementDate={movementDate}
      dateError={dateError}
      selected={selected}
      note={note}
      pending={pending}
      canSubmit={canSubmit}
      onQuantityChange={editQuantity}
      onNoteChange={setNote}
      onRemove={removeSupply}
      onSubmit={submit}
    />
  ) : (
    <p className="border-border text-muted-foreground m-5 rounded-2xl border border-dashed p-6 text-center text-sm">
      Select supplies to enter their quantities and a shared note.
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
        selectedIds={selections.map((item) => item.supply.id)}
        pending={pending}
        onSelect={canTake ? selectSupply : undefined}
        canSelect={(supply) => supply.status !== "OUT" && supply.hasUnitMapping}
      />
      {canTake && isDesktop ? (
        <aside
          aria-label="Supply selection"
          className="border-border bg-card hidden overflow-hidden rounded-3xl border shadow-[0_22px_65px_rgba(44,28,17,0.14)] lg:sticky lg:top-20 lg:block"
        >
          <div className={reviewHeaderClass}>
            <h2 className="text-3xl" style={{ fontFamily: displayFont }}>
              Supply selection ({selected.length})
            </h2>
            <p className="mt-1 text-sm text-white/80">{reviewDescription}</p>
          </div>
          {review}
        </aside>
      ) : null}
      {canTake && !isDesktop ? (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <div className="pointer-events-none fixed inset-x-3 bottom-4 z-30 flex justify-end lg:hidden">
            <Button
              ref={reviewButton}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={sheetOpen}
              className="pointer-events-auto h-11 rounded-full px-5 shadow-lg"
              onClick={() => setSheetOpen(true)}
            >
              Review selection ({selected.length})
            </Button>
          </div>
          <SheetContent
            className="bg-card gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md [&>[data-slot=sheet-close]]:text-white"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              reviewButton.current?.focus();
            }}
          >
            <SheetHeader className={cn(reviewHeaderClass, "pr-12")}>
              <SheetTitle className="text-3xl text-white" style={{ fontFamily: displayFont }}>
                Supply selection ({selected.length})
              </SheetTitle>
              <SheetDescription className="text-white/80">{reviewDescription}</SheetDescription>
            </SheetHeader>
            {review}
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

function SupplyReviewForm({
  movementDate,
  dateError,
  selected,
  note,
  pending,
  canSubmit,
  onQuantityChange,
  onNoteChange,
  onRemove,
  onSubmit,
}: {
  movementDate: string;
  dateError: string;
  selected: ReviewSelection[];
  note: string;
  pending: boolean;
  canSubmit: boolean;
  onQuantityChange: (id: string, value: string) => void;
  onNoteChange: (value: string) => void;
  onRemove: (id: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const noteId = useId();
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-4 p-4 sm:p-5 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto"
    >
      <input type="hidden" name="movementDate" value={movementDate} />
      <p className="text-muted-foreground text-sm">Withdrawal date: {movementDate}</p>
      {dateError ? (
        <p role="alert" className="text-destructive text-sm">
          {dateError}
        </p>
      ) : null}
      {selected.map((item) => (
        <SupplyReviewItem
          key={item.supply.id}
          item={item}
          pending={pending}
          onQuantityChange={onQuantityChange}
          onRemove={onRemove}
        />
      ))}
      <div>
        <label htmlFor={noteId} className="block text-sm font-semibold">
          Note for all items <span className="text-muted-foreground font-normal">(optional)</span>
        </label>
        <Input
          id={noteId}
          name="note"
          className="mt-1"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          disabled={pending}
        />
      </div>
      <Button type="submit" className="h-11 w-full rounded-full" disabled={pending || !canSubmit}>
        {pending
          ? "Recording…"
          : "Take out (" + selected.length + (selected.length === 1 ? " item)" : " items)")}
      </Button>
    </form>
  );
}

function SupplyReviewItem({
  item: { supply, quantity, error, unavailable },
  pending,
  onQuantityChange,
  onRemove,
}: {
  item: ReviewSelection;
  pending: boolean;
  onQuantityChange: (id: string, value: string) => void;
  onRemove: (id: string) => void;
}) {
  const quantityId = useId();
  const quantityRef = useRef<HTMLInputElement>(null);
  const numericQuantity = Number(quantity);
  function stepQuantity(delta: number) {
    const input = quantityRef.current;
    if (!input) return;
    input.stepUp(Math.round(delta / Number(supply.step)));
    onQuantityChange(supply.id, input.value);
  }
  return (
    <div className="border-border bg-muted/30 rounded-2xl border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold wrap-break-word">{supply.name}</h3>
          <p className="text-muted-foreground text-sm">{supply.stockQtyLabel} on hand</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="shrink-0 rounded-full"
          disabled={pending}
          aria-label={"Remove " + supply.name}
          onClick={() => onRemove(supply.id)}
        >
          Remove
        </Button>
      </div>
      <label htmlFor={quantityId} className="mt-4 block text-sm font-semibold">
        {supply.name} quantity ({supply.unit})
      </label>
      <div className="border-border bg-card mt-1 flex items-center gap-1 rounded-full border p-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={"Decrease " + supply.name + " quantity"}
          className="shrink-0 rounded-full"
          disabled={pending || unavailable || numericQuantity - 1 < Number(supply.step)}
          onClick={() => stepQuantity(-1)}
        >
          <Minus />
        </Button>
        <Input
          ref={quantityRef}
          id={quantityId}
          name={"quantity:" + supply.id}
          type="number"
          inputMode="decimal"
          min={supply.step}
          max={supply.stockQty}
          step={supply.step}
          placeholder="0"
          required
          value={quantity}
          disabled={pending || unavailable}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? quantityId + "-error" : undefined}
          onChange={(event) => onQuantityChange(supply.id, event.target.value)}
          className="min-w-0 rounded-full text-center tabular-nums"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={"Increase " + supply.name + " quantity"}
          className="shrink-0 rounded-full"
          disabled={pending || unavailable || numericQuantity + 1 > Number(supply.stockQty)}
          onClick={() => stepQuantity(1)}
        >
          <Plus />
        </Button>
      </div>
      {error ? (
        <p id={quantityId + "-error"} role="alert" className="text-destructive mt-2 text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
