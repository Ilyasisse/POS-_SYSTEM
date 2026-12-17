"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import posthog from "posthog-js";
import { ThemeProvider } from "@/components/theme-provider";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

const posthogConfigured = Boolean(
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN && process.env.NEXT_PUBLIC_POSTHOG_HOST,
);

type SessionUser = { id: string; email?: string; name?: string; role?: string };

function SessionAnalytics() {
  const { data } = useQuery({
    queryKey: ["analytics-session"],
    enabled: posthogConfigured,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/auth/session", { cache: "no-store", signal });
      return response.ok ? (response.json() as Promise<{ user?: SessionUser }>) : null;
    },
    staleTime: Infinity,
  });
  const user = data?.user;
  useEffect(() => {
    if (!user) return;
    posthog.identify(user.id, { email: user.email, name: user.name, role: user.role });
  }, [user]);
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <SessionAnalytics />
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <TooltipProvider delayDuration={250}>
          <ToastProvider>{children}</ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
