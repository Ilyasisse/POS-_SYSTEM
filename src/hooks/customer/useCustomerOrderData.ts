"use client";

import { useQuery } from "@tanstack/react-query";
import type { Category, Product, StaffSummary } from "@/lib/types";

const emptyProducts: Product[] = [];
const emptyCategories: Category[] = [];
const emptyBaristas: StaffSummary[] = [];

async function loadJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok)
    throw new Error("The ordering menu is unavailable. Please refresh and try again.");
  return response.json() as Promise<T>;
}

export function useCustomerOrderData() {
  const { data, isPending, error } = useQuery({
    queryKey: ["customer-order-catalog"],
    queryFn: async ({ signal }) => {
      const [productsAll, categories, baristas] = await Promise.all([
        loadJson<Product[]>("/api/GET/Product/all", signal),
        loadJson<Category[]>("/api/GET/Category", signal),
        loadJson<StaffSummary[]>("/api/public/baristas", signal),
      ]);
      return { productsAll, categories, baristas };
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  return {
    productsAll: data?.productsAll ?? emptyProducts,
    categories: data?.categories ?? emptyCategories,
    baristas: data?.baristas ?? emptyBaristas,
    loading: isPending,
    error: error?.message ?? null,
  };
}
