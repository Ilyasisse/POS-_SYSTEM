"use client";
import type { ActionDispatch } from "react";
import type { CartLine } from "@/lib/types";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAos } from "@/components/AosInitializer";
import { useWaiterCart } from "@/hooks/waiter/useWaiterCart";
import { useWaiterData } from "@/hooks/waiter/useWaiterData";
import type { Category, Product } from "@/lib/types";
import CustomerOrderHeader from "@/components/customer/UI/CustomerOrderHeader";
import MenuBrowserPanel from "@/components/customer/UI/MenuBrowserPanel";
import ProductGridPanel from "@/components/customer/UI/ProductGridPanel";
import CustomerModifierModal from "@/components/customer/CustomerModifierModal";
import CustomerCartSheet, { CustomerCartPanel } from "@/components/customer/CustomerCartSheet";
import { bodyFont, displayFont } from "@/components/customer/customer-order-styles";
import {
  buildModifierLines,
  getProductModifierGroups,
  type SelectedModifiersMap,
} from "@/components/customer/customer-order-utils";
type TableOption = {
  id: string;
  name: string;
};
type Props = {
  tables: TableOption[];
  initialTableId?: string;
  orderType?: "DINE_IN" | "TAKEOUT";
  workflow?: "V1";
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
  | {
      type: "table";
      value: string;
    }
  | {
      type: "category";
      value: string;
    }
  | {
      type: "search";
      value: string;
    }
  | {
      type: "note";
      value: string;
    }
  | {
      type: "paymentMethod";
      value: string;
    }
  | {
      type: "modifierOpen";
      product: Product;
    }
  | {
      type: "modifierClose";
    }
  | {
      type: "cartOpen";
    }
  | {
      type: "cartClose";
    }
  | {
      type: "cleared";
    }
  | {
      type: "added";
    }
  | {
      type: "submitting";
    }
  | {
      type: "failed";
      error: string;
    }
  | {
      type: "finished";
    };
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
function TablePicker({
  open,
  tables,
  onSelect,
}: {
  open: boolean;
  tables: TableOption[];
  onSelect: (id: string) => void;
}) {
  return (
    <Dialog open={open}>
      <DialogContent
        showCloseButton={false}
        className="border-border bg-card max-w-2xl rounded-[2rem] border p-6 sm:p-8"
      >
        <DialogHeader>
          <DialogTitle
            className="text-foreground text-center text-3xl sm:text-4xl"
            style={{ fontFamily: displayFont }}
          >
            Select an available table
          </DialogTitle>
          <DialogDescription className="text-center text-base">
            Choose the table before adding items. Occupied tables are hidden.
          </DialogDescription>
        </DialogHeader>
        {tables.length ? (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tables.map((table) => (
              <Button
                key={table.id}
                type="button"
                variant="outline"
                onClick={() => onSelect(table.id)}
                className="border-border bg-card text-foreground hover:border-ring hover:bg-accent dark:bg-card dark:hover:bg-accent min-h-24 rounded-[1.5rem] border text-xl font-semibold shadow-sm"
              >
                {table.name}
              </Button>
            ))}
          </div>
        ) : (
          <div className="border-border text-muted-foreground mt-4 rounded-[1.5rem] border border-dashed p-8 text-center">
            Every active table is currently occupied.
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
export default function CashierOrderExperience({
  tables,
  initialTableId = "",
  orderType = "DINE_IN",
  workflow,
}: Props) {
  const isV1 = workflow === "V1";
  const submission = useRef<{
    key: string;
    body: string;
  } | null>(null);
  const submitting = useRef(false);
  const isTakeaway = orderType === "TAKEOUT";
  const router = useRouter();
  const { toast } = useToast();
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
    if (submitting.current) return;
    if (!isV1 && !isTakeaway && !state.tableId) {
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
    submitting.current = true;
    try {
      dispatch({ type: "submitting" });
      const payload = {
        ...(!isV1 && isTakeaway
          ? { orderType, paymentMethod: state.paymentMethod }
          : isV1
            ? {}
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
      };
      const body = JSON.stringify(payload);
      if (isV1 && submission.current?.body !== body)
        submission.current = { key: crypto.randomUUID(), body };
      const response = await fetch(
        isV1 ? "/api/cashier/v1/orders" : isTakeaway ? "/api/orders" : "/api/orders/table",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: isV1
            ? JSON.stringify({ ...payload, submissionKey: submission.current!.key })
            : body,
        },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "The order could not be sent.");
      clearCart();
      submission.current = null;
      if (isV1)
        toast({
          tone: "success",
          description: "Order sent to the kitchen and recorded as unpaid.",
        });
      router.push(
        isV1
          ? "/cashiers/v1?orderStatus=sent"
          : `/cashiers?orderStatus=${isTakeaway ? "takeaway_paid" : "sent"}`,
      );
      router.refresh();
    } catch (error) {
      dispatch({
        type: "failed",
        error: error instanceof Error ? error.message : "Something went wrong.",
      });
    } finally {
      submitting.current = false;
      dispatch({ type: "finished" });
    }
  }
  return (
    <main
      className="bg-size[28px_28px,auto] text-foreground relative min-h-dvh overflow-hidden bg-[linear-gradient(120deg,rgba(31,41,55,0.10)_0_1px,transparent_1px_100%),linear-gradient(180deg,#f4eadb_0%,#fffaf3_34%,#e7d1b1_100%)] dark:bg-[linear-gradient(120deg,rgba(255,255,255,0.04)_0_1px,transparent_1px_100%),linear-gradient(180deg,var(--background)_0%,var(--card)_45%,var(--background)_100%)]"
      style={{ fontFamily: bodyFont }}
    >
      <TablePicker
        open={!isV1 && !isTakeaway && !state.tableId}
        tables={tables}
        onSelect={(value) => dispatch({ type: "table", value })}
      />
      <div className="relative mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-5 lg:px-8 lg:py-6">
        <CustomerOrderHeader
          title="Cashier order"
          subtitle={
            isV1
              ? "New order · pay after eating"
              : isTakeaway
                ? "Takeaway · paid at the counter"
                : tableName
                  ? `Ordering for ${tableName}`
                  : "Select a table to begin"
          }
          resetLabel="Clear order"
          cartLabel="Order"
          cartSubtotal={cartSubtotal}
          cartCount={cartCount}
          hideCartOnDesktop
          onReset={() => {
            clearCart();
            dispatch({ type: "cleared" });
          }}
          onOpenCart={() => dispatch({ type: "cartOpen" })}
        />
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
          <div className="min-w-0">
            <MenuBrowserPanel
              searchTerm={state.searchTerm}
              categoryChips={categoryChips}
              selectedCategory={selectedCategory}
              onSearchChange={(value) => dispatch({ type: "search", value })}
              onCategorySelect={(value) =>
                startFiltering(() => dispatch({ type: "category", value }))
              }
            />
            <ProductGridPanel
              loading={loading}
              filteredProducts={filteredProducts}
              baristas={baristas}
              selectedCategoryName={
                categoryChips.find((category) => category.id === selectedCategory)?.name ?? "All"
              }
              isFiltering={isFiltering}
              onProductClick={addProduct}
            />
          </div>
          <CashierCartPanel
            isV1={isV1}
            isTakeaway={isTakeaway}
            tableName={tableName}
            cart={cart}
            state={state}
            cartSubtotal={cartSubtotal}
            cartCount={cartCount}
            dispatch={dispatch}
            changeQuantity={changeQuantity}
            removeFromCart={removeFromCart}
            clearCart={clearCart}
            sendOrder={sendOrder}
          />
        </div>
      </div>
      <CustomerModifierModal
        open={state.modifierOpen}
        product={state.selectedProduct}
        baristas={baristas}
        onClose={() => dispatch({ type: "modifierClose" })}
        onConfirm={confirmModifiers}
      />
      <CashierCartSheet
        isV1={isV1}
        isTakeaway={isTakeaway}
        tableName={tableName}
        state={state}
        isDesktopCartPanel={isDesktopCartPanel}
        cart={cart}
        cartSubtotal={cartSubtotal}
        cartCount={cartCount}
        dispatch={dispatch}
        changeQuantity={changeQuantity}
        removeFromCart={removeFromCart}
        clearCart={clearCart}
        sendOrder={sendOrder}
      />
    </main>
  );
}
function CashierCartPanel({
  isV1,
  isTakeaway,
  tableName,
  cart,
  state,
  cartSubtotal,
  cartCount,
  dispatch,
  changeQuantity,
  removeFromCart,
  clearCart,
  sendOrder,
}: {
  isV1: boolean;
  isTakeaway: boolean;
  tableName: string;
  cart: CartLine[];
  state: State;
  cartSubtotal: number;
  cartCount: number;
  dispatch: ActionDispatch<[action: Action]>;
  changeQuantity: (cartKey: string, delta: number) => void;
  removeFromCart: (cartKey: string) => void;
  clearCart: () => void;
  sendOrder: () => Promise<void>;
}) {
  return (
    <CustomerCartPanel
      mode="cashier"
      tableName={isV1 ? "New order" : isTakeaway ? "Takeaway order" : tableName}
      cart={cart}
      customerName=""
      customerPhone=""
      orderNote={state.orderNote}
      cartSubtotal={cartSubtotal}
      cartCount={cartCount}
      isSubmitting={state.submitting}
      submitMessage={state.message}
      submitError={state.error}
      onClose={() => dispatch({ type: "cartClose" })}
      onCustomerNameChange={() => undefined}
      onCustomerPhoneChange={() => undefined}
      onOrderNoteChange={(value) => dispatch({ type: "note", value })}
      paymentMethod={isTakeaway ? state.paymentMethod : undefined}
      checkoutLabel={isV1 ? "Send to Kitchen" : isTakeaway ? "Pay and send to kitchen" : undefined}
      onPaymentMethodChange={
        isTakeaway ? (value) => dispatch({ type: "paymentMethod", value }) : undefined
      }
      onChangeQuantity={changeQuantity}
      onRemove={removeFromCart}
      onClearCart={() => {
        clearCart();
        dispatch({ type: "cleared" });
      }}
      onCheckout={sendOrder}
    />
  );
}
function CashierCartSheet({
  isV1,
  isTakeaway,
  tableName,
  state,
  isDesktopCartPanel,
  cart,
  cartSubtotal,
  cartCount,
  dispatch,
  changeQuantity,
  removeFromCart,
  clearCart,
  sendOrder,
}: {
  isV1: boolean;
  isTakeaway: boolean;
  tableName: string;
  state: State;
  isDesktopCartPanel: boolean;
  cart: CartLine[];
  cartSubtotal: number;
  cartCount: number;
  dispatch: ActionDispatch<[action: Action]>;
  changeQuantity: (cartKey: string, delta: number) => void;
  removeFromCart: (cartKey: string) => void;
  clearCart: () => void;
  sendOrder: () => Promise<void>;
}) {
  return (
    <CustomerCartSheet
      mode="cashier"
      tableName={isV1 ? "New order" : isTakeaway ? "Takeaway order" : tableName}
      open={state.cartOpen && !isDesktopCartPanel}
      cart={cart}
      customerName=""
      customerPhone=""
      orderNote={state.orderNote}
      cartSubtotal={cartSubtotal}
      cartCount={cartCount}
      isSubmitting={state.submitting}
      submitMessage={state.message}
      submitError={state.error}
      onClose={() => dispatch({ type: "cartClose" })}
      onCustomerNameChange={() => undefined}
      onCustomerPhoneChange={() => undefined}
      onOrderNoteChange={(value) => dispatch({ type: "note", value })}
      paymentMethod={isTakeaway ? state.paymentMethod : undefined}
      checkoutLabel={isV1 ? "Send to Kitchen" : isTakeaway ? "Pay and send to kitchen" : undefined}
      onPaymentMethodChange={
        isTakeaway ? (value) => dispatch({ type: "paymentMethod", value }) : undefined
      }
      onChangeQuantity={changeQuantity}
      onRemove={removeFromCart}
      onClearCart={() => {
        clearCart();
        dispatch({ type: "cleared" });
      }}
      onCheckout={sendOrder}
    />
  );
}
