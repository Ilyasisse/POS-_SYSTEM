"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";

export async function v1Fetch<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data as T;
}

export function useV1Polling<T>(url: string, initial: T, intervalMs: number) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const running = useRef(false);
  const warned = useRef(false);
  const { toast } = useToast();
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (running.current) return;
      running.current = true;
      try {
        const next = await v1Fetch<T>(url, { signal });
        if (!signal?.aborted) {
          setData(next);
          setError("");
          warned.current = false;
        }
      } catch (cause) {
        if (signal?.aborted) return;
        const message = cause instanceof Error ? cause.message : "Could not refresh.";
        setError(message);
        if (!warned.current) {
          toast({ tone: "error", description: message });
          warned.current = true;
        }
      } finally {
        running.current = false;
      }
    },
    [url, toast],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(controller.signal);
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh(controller.signal);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, intervalMs]);
  return { data, error, refresh };
}
