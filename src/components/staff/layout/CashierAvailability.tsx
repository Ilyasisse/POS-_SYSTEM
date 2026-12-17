"use client";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/toast";

type Availability = "AVAILABLE" | "BUSY" | "AWAY" | "OFFLINE";
const presenceQueryKey = ["cashier-presence"] as const;

export default function CashierAvailability() {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data, error } = useQuery({
    queryKey: presenceQueryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/staff/presence", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load cashier status.");
      return response.json() as Promise<{ availability: Availability }>;
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (error) toast({ tone: "error", description: error.message });
  }, [error, toast]);

  const heartbeat = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    await fetch("/api/staff/presence", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    void heartbeat();
    const interval = window.setInterval(() => void heartbeat(), 30_000);
    window.addEventListener("focus", heartbeat);
    document.addEventListener("visibilitychange", heartbeat);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", heartbeat);
      document.removeEventListener("visibilitychange", heartbeat);
    };
  }, [heartbeat]);

  async function change(value: Availability) {
    setBusy(true);
    try {
      await queryClient.cancelQueries({ queryKey: presenceQueryKey });
      const response = await fetch("/api/staff/presence", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availability: value }),
      });
      if (!response.ok) throw new Error("Could not save status. Try again.");
      queryClient.setQueryData(presenceQueryKey, { availability: value });
      toast({ tone: "success", description: "Cashier status updated." });
    } catch (cause) {
      toast({
        tone: "error",
        description: cause instanceof Error ? cause.message : "Could not save status.",
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <label className="text-xs">
      My status
      <select
        aria-label="Cashier availability"
        disabled={busy}
        value={data?.availability ?? "OFFLINE"}
        onChange={(event) => void change(event.target.value as Availability)}
        className="bg-background ml-2 rounded-lg border p-2"
      >
        <option value="AVAILABLE">Available</option>
        <option value="BUSY">Busy</option>
        <option value="AWAY">Away</option>
        <option value="OFFLINE">Offline</option>
      </select>
    </label>
  );
}
