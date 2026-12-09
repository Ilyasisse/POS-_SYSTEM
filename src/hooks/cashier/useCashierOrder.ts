"use client";

import { useDeferredValue, useEffect, useMemo, useReducer, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAos } from "@/components/AosInitializer";
import { useWaiterCart } from "@/hooks/waiter/useWaiterCart";
import { useWaiterData } from "@/hooks/waiter/useWaiterData";
import type { Category, Product } from "@/lib/types";
import {
  buildModifierLines,
  getProductModifierGroups,
  type SelectedModifiersMap,
} from "@/components/customer/customer-order-utils";

type TableOption = { id: string; name: string };
export type CashierOrderOptions = {
  tables: TableOption[];
  initialTableId?: string;
  orderType?: "DINE_IN" | "TAKEOUT";
};
type State = {
  tableId: string;
  categoryId: string;
  searchTerm: string;
  orderNote: string;
  paymentMethod: string;
  selectedProduct: Product | null;
  modifierOpen: boolean;
  cartOpen: boolean;
  submitting: boolean;
  message: string;
  error: string;
};
type Action =
  | { type: "table"; value: string }
  | { type: "category"; value: string }
  | { type: "search"; value: string }
  | { type: "note"; value: string }
  | { type: "paymentMethod"; value: string }
  | { type: "modifierOpen"; product: Product }
  | { type: "modifierClose" }
  | { type: "cartOpen" }
  | { type: "cartClose" }
  | { type: "cleared" }
  | { type: "added" }
  | { type: "submitting" }
  | { type: "failed"; error: string }
  | { type: "finished" };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "table":
      return { ...state, tableId: action.value, error: "" };
    case "category":
      return { ...state, categoryId: action.value };
    case "search":
      return { ...state, searchTerm: action.value };
    case "note":
      return { ...state, orderNote: action.value };
    case "paymentMethod":
      return { ...state, paymentMethod: action.value, error: "" };
    case "modifierOpen":
      return { ...state, selectedProduct: action.product, modifierOpen: true };
    case "modifierClose":
      return { ...state, selectedProduct: null, modifierOpen: false };
    case "cartOpen":
      return { ...state, cartOpen: true };
    case "cartClose":
      return { ...state, cartOpen: false };
    case "cleared":
      return { ...state, orderNote: "", message: "", error: "" };
    case "added":
      return { ...state, cartOpen: true, message: "", error: "" };
    case "submitting":
      return {
        ...state,
        submitting: true,
        message: "Sending the order to the kitchen...",
        error: "",
      };
    case "failed":
      return { ...state, error: action.error, message: "", cartOpen: true };
    case "finished":
      return { ...state, submitting: false };
  }
}

function getCategories(categories: Category[], products: Product[]) {
  if (categories.length) return categories;
  return Array.from(
    new Map(
      products
        .map((product) => product.category)
        .filter((category): category is NonNullable<Product["category"]> =>
          Boolean(category?.id && category?.name),
        )
        .map((category, index) => [
          category.id,
          {
            id: category.id,
            name: category.name,
            sortOrder: index,
            isActive: true,
            iconUrl: null,
            station: category.station ?? null,
          } satisfies Category,
        ]),
    ).values(),
  );
}

function useDesktopCartPanel() {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1024px)");
    const updateMatch = () => setIsDesktop(mediaQuery.matches);

    updateMatch();
    mediaQuery.addEventListener("change", updateMatch);
    return () => mediaQuery.removeEventListener("change", updateMatch);
  }, []);

  return isDesktop;
}

export function useCashierOrder({
  tables,
  initialTableId = "",
  orderType = "DINE_IN",
}: CashierOrderOptions) {
  const isTakeaway = orderType === "TAKEOUT";
  const router = useRouter();
  const isDesktopCartPanel = useDesktopCartPanel();
  const [state, dispatch] = useReducer(reducer, {
    tableId: tables.some((table) => table.id === initialTableId) ? initialTableId : "",
    categoryId: "all",
    searchTerm: "",
    orderNote: "",
    paymentMethod: "",
    selectedProduct: null,
    modifierOpen: false,
    cartOpen: false,
    submitting: false,
    message: "",
    error: "",
  });
  const { productsAll, categories, baristas, loading } = useWaiterData();
  const { cart, addToCart, changeQuantity, removeFromCart, clearCart, calculateCartTotal } =
    useWaiterCart();
  const deferredSearch = useDeferredValue(state.searchTerm);
  const [isFiltering, startFiltering] = useTransition();
  const products = useMemo(
    () =>
      productsAll.map((product) => ({
        ...product,
        price: Number(product.price) || 0,
      })),
    [productsAll],
  );
  const menuCategories = useMemo(() => getCategories(categories, products), [categories, products]);
  const categoryChips = useMemo(
    () => [
      { id: "all", name: "All", count: products.length },
      ...menuCategories.map((category) => ({
        id: category.id,
        name: category.name,
        count: products.filter((product) => product.category?.id === category.id).length,
      })),
    ],
    [menuCategories, products],
  );
  const selectedCategory = categoryChips.some((category) => category.id === state.categoryId)
    ? state.categoryId
    : "all";
  const filteredProducts = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    return products.filter(
      (product) =>
        (selectedCategory === "all" || product.category?.id === selectedCategory) &&
        (!term ||
          product.name.toLowerCase().includes(term) ||
          (product.description ?? "").toLowerCase().includes(term)),
    );
  }, [deferredSearch, products, selectedCategory]);
  const tableName = tables.find((table) => table.id === state.tableId)?.name ?? "";
  const cartCount = cart.reduce((count, item) => count + item.quantity, 0);
  const cartSubtotal = calculateCartTotal();
  useAos(
    cart.length,
    state.cartOpen,
    filteredProducts.length,
    isFiltering,
    state.modifierOpen,
    selectedCategory,
  );

  function addProduct(product: Product) {
    if (product.category?.station === "BARISTA" && !baristas.length) {
      dispatch({
        type: "failed",
        error: "Barista items are unavailable right now.",
      });
      return;
    }
    if (getProductModifierGroups(product).length) {
      dispatch({ type: "modifierOpen", product });
      return;
    }
    addToCart({
      ...product,
      station: product.category?.station ?? null,
      selectedModifiers: [],
      finalPrice: Number(product.price) || 0,
    });
    dispatch({ type: "added" });
  }

  function confirmModifiers(
    product: Product,
    selected: SelectedModifiersMap,
    baristaId: string | null,
  ) {
    const modifiers = buildModifierLines(product, selected);
    const barista = baristaId ? baristas.find((item) => item.id === baristaId) : null;
    addToCart({
      ...product,
      station: product.category?.station ?? null,
      selectedModifiers: modifiers,
      finalPrice:
        (Number(product.price) || 0) +
        modifiers.reduce((sum, modifier) => sum + modifier.price * modifier.qty, 0),
      assignedUserId: barista?.id ?? null,
      assignedUserName: barista?.fullName ?? null,
    });
    dispatch({ type: "modifierClose" });
    dispatch({ type: "added" });
  }

  async function sendOrder() {
    if (!isTakeaway && !state.tableId) {
      dispatch({
        type: "failed",
        error: "Select a table before sending the order.",
      });
      return;
    }
    if (isTakeaway && !state.paymentMethod) {
      dispatch({ type: "failed", error: "Select a payment method." });
      return;
    }
    if (!cart.length) {
      dispatch({
        type: "failed",
        error: "Add at least one item to the order.",
      });
      return;
    }
    try {
      dispatch({ type: "submitting" });
      const response = await fetch(isTakeaway ? "/api/orders" : "/api/orders/table", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isTakeaway
            ? { orderType, paymentMethod: state.paymentMethod }
            : { tableId: state.tableId }),
          notes: state.orderNote,
          items: cart.map((item) => ({
            productId: item.id,
            qty: item.quantity,
            assignedBaristaId: item.assignedUserId ?? null,
            modifiers: item.selectedModifiers.map((modifier) => ({
              modifierId: modifier.optionId,
              qty: modifier.qty,
            })),
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "The order could not be sent.");
      clearCart();
      router.push(`/cashier?orderStatus=${isTakeaway ? "takeaway_paid" : "sent"}`);
      router.refresh();
    } catch (error) {
      dispatch({
        type: "failed",
        error: error instanceof Error ? error.message : "Something went wrong.",
      });
    } finally {
      dispatch({ type: "finished" });
    }
  }

  return {
    isTakeaway,
    isDesktopCartPanel,
    state,
    dispatch,
    baristas,
    loading,
    cart,
    changeQuantity,
    removeFromCart,
    clearCart,
    isFiltering,
    startFiltering,
    categoryChips,
    selectedCategory,
    filteredProducts,
    tableName,
    cartCount,
    cartSubtotal,
    addProduct,
    confirmModifiers,
    sendOrder,
  };
}
