"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { stockLabels } from "@/components/inventory/stock-labels";
import { saveSupplyStockPreferences } from "../actions";
import { OpeningStockFields, StockPreferenceSwitches } from "../_compoents/StockPreferenceFields";
import { useSupplyForm } from "../_compoents/useSupplyForm";

export default function SupplyStockPreferencesForm({
  supply,
}: {
  supply: {
    id: string;
    version: string;
    trackStock: boolean;
    alertsEnabled: boolean;
    unit: string;
    token: string;
    whole: boolean;
    status: keyof typeof stockLabels;
    balance: { quantity: string; threshold: string } | null;
  };
}) {
  const router = useRouter();
  const [track, setTrack] = useState(supply.trackStock);
  const [alerts, setAlerts] = useState(supply.alertsEnabled);
  const changed = track !== supply.trackStock;
  const opening = changed && track;
  const form = useSupplyForm(
    saveSupplyStockPreferences,
    "Stock settings saved.",
    false,
    undefined,
    () => router.refresh(),
  );
  return (
    <Card className="max-w-2xl p-5">
      <form onSubmit={form.submit}>
        <input type="hidden" name="supplyId" value={supply.id} />
        <input type="hidden" name="version" value={supply.version} />
        <input type="hidden" name="stockUnit" value={supply.token} />
        <fieldset disabled={form.pending} className="grid gap-3">
          <legend className="mb-3 font-semibold">Stock settings</legend>
          <p className="text-muted-foreground text-sm">
            {stockLabels[supply.status]}
            {supply.balance &&
              ` · ${supply.balance.quantity} ${supply.unit} on hand · Threshold ${supply.balance.threshold} ${supply.unit}`}
          </p>
          <StockPreferenceSwitches
            track={track}
            alerts={alerts}
            setTrack={setTrack}
            setAlerts={setAlerts}
          />
          {opening && <OpeningStockFields unit={supply.unit} whole={supply.whole} />}
          {changed && (
            <label key={String(alerts)} className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirmTracking" value="yes" required className="mt-1" />
              {opening
                ? `Use this physical count and keep stock emails ${alerts ? "on" : "off"}.`
                : "Keep the current balance on record and stop updating it."}
            </label>
          )}
          {form.error && (
            <p id={form.errorId} role="alert" className="text-destructive text-sm">
              {form.error.error}
            </p>
          )}
          <Button type="submit" disabled={!changed && alerts === supply.alertsEnabled}>
            {form.pending ? "Saving…" : "Save stock settings"}
          </Button>
        </fieldset>
      </form>
    </Card>
  );
}
