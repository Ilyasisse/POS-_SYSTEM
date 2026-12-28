"use client";

import { Input } from "@/components/ui/input";

type Props = {
  track: boolean;
  setTrack: (track: boolean) => void;
  alerts: boolean;
  setAlerts: (alerts: boolean) => void;
};

export function StockPreferenceSwitches({ track, setTrack, alerts, setAlerts }: Props) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={track}
          onChange={(event) => {
            setTrack(event.target.checked);
            if (!event.target.checked) setAlerts(false);
          }}
        />
        Track stock
      </label>
      <input type="hidden" name="trackStock" value={String(track)} />
      <label className="has-disabled:text-muted-foreground flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={alerts}
          disabled={!track}
          onChange={(event) => setAlerts(event.target.checked)}
        />
        Low-stock email alerts
      </label>
      <input type="hidden" name="lowStockAlertsEnabled" value={String(track && alerts)} />
    </div>
  );
}

export function OpeningStockFields({ unit, whole }: { unit: string; whole: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-2 text-sm">
        Physical opening count ({unit})
        <Input name="stockQty" type="number" min="0" step={whole ? "1" : "any"} required />
      </label>
      <label className="grid gap-2 text-sm">
        Low-stock threshold ({unit})
        <Input name="lowStockThreshold" type="number" min="0" step="any" required />
      </label>
    </div>
  );
}
