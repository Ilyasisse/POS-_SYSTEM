"use client";

import type { CanonicalUnit } from "@prisma/client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { withdrawalPresetFields } from "@/lib/inventory/supply-units";
import { useSupplyForm } from "../_compoents/useSupplyForm";
import { saveWithdrawalPresets } from "../actions";

export default function SupplyWithdrawalPresetsForm({
  supplyId,
  version,
  unit,
  canonicalUnit,
  amounts,
}: {
  supplyId: string;
  version: string;
  unit: string;
  canonicalUnit: CanonicalUnit | null;
  amounts: string[];
}) {
  const router = useRouter();
  const form = useSupplyForm(
    saveWithdrawalPresets,
    "Quick withdrawal amounts saved.",
    false,
    undefined,
    () => router.refresh(),
  );

  return (
    <Card className="max-w-2xl gap-3 p-5">
      <h2 className="text-lg font-semibold">Quick withdrawal amounts</h2>
      {canonicalUnit ? (
        <form onSubmit={form.submit}>
          <input type="hidden" name="supplyId" value={supplyId} />
          <input type="hidden" name="version" value={version} />
          <fieldset disabled={form.pending} className="grid gap-4">
            <p className="text-muted-foreground text-sm">
              These amounts appear as shortcuts on mobile inventory. Clear all three and save to use
              the standard amounts.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              {withdrawalPresetFields.map((field, index) => (
                <label key={field} className="grid content-start gap-2 text-sm">
                  <span>
                    Amount {index + 1} ({unit})
                  </span>
                  <Input
                    name={field}
                    inputMode={canonicalUnit === "PIECE" ? "numeric" : "decimal"}
                    defaultValue={amounts[index] ?? ""}
                    {...form.fieldError(field)}
                  />
                  {form.error?.field === field && (
                    <span id={form.errorId} role="alert" className="text-destructive">
                      {form.error.error}
                    </span>
                  )}
                </label>
              ))}
            </div>
            <Button type="submit" className="justify-self-start">
              {form.pending ? "Saving…" : "Save quick amounts"}
            </Button>
          </fieldset>
        </form>
      ) : (
        <p className="text-muted-foreground text-sm">
          Save a stock unit for this supply to set quick withdrawal amounts.
        </p>
      )}
    </Card>
  );
}
