"use client";

import { useId } from "react";
import { Switch } from "radix-ui";
import { Input } from "@/components/ui/input";

type Props = {
  track: boolean;
  setTrack: (track: boolean) => void;
  alerts: boolean;
  setAlerts: (alerts: boolean) => void;
};

function StockPreferenceSwitch({
  label,
  enabled,
  disabled,
  onChange,
}: {
  label: string;
  enabled: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-9 items-center gap-2">
      <Switch.Root
        id={id}
        type="button"
        checked={enabled}
        disabled={disabled}
        onCheckedChange={onChange}
        className="peer bg-muted-foreground/35 data-[state=checked]:bg-primary focus-visible:ring-ring relative h-5 w-9 shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50"
      >
        <Switch.Thumb className="bg-background block size-4 translate-x-0.5 rounded-full shadow-sm transition-transform data-[state=checked]:translate-x-[1.125rem]" />
      </Switch.Root>
      <label htmlFor={id} className="peer-disabled:text-muted-foreground text-sm">
        {label}
      </label>
    </div>
  );
}

export function StockPreferenceSwitches({ track, setTrack, alerts, setAlerts }: Props) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <StockPreferenceSwitch
        label="Track stock"
        enabled={track}
        onChange={(enabled) => {
          setTrack(enabled);
          if (!enabled) setAlerts(false);
        }}
      />
      <input type="hidden" name="trackStock" value={String(track)} />
      <StockPreferenceSwitch
        label="Low-stock email alerts"
        enabled={alerts}
        disabled={!track}
        onChange={setAlerts}
      />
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
