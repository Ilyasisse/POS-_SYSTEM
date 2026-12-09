"use client";
import CustomerOrderHeader from "@/components/customer/UI/CustomerOrderHeader";
import MenuBrowserPanel from "@/components/customer/UI/MenuBrowserPanel";
import ProductGridPanel from "@/components/customer/UI/ProductGridPanel";
import CustomerModifierModal from "@/components/customer/CustomerModifierModal";
import CustomerCartSheet, { CustomerCartPanel } from "@/components/customer/CustomerCartSheet";
import { bodyFont } from "@/components/customer/customer-order-styles";
import { useCashierOrder, type CashierOrderOptions } from "@/hooks/cashier/useCashierOrder";
import TablePicker from "./TablePicker";

export default function CashierOrderExperience(props: CashierOrderOptions) {
  const { tables } = props;
  const {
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
  } = useCashierOrder(props);

  return (
    <main
      className="bg-size[28px_28px,auto] text-foreground relative min-h-dvh overflow-hidden bg-[linear-gradient(120deg,rgba(31,41,55,0.10)_0_1px,transparent_1px_100%),linear-gradient(180deg,#f4eadb_0%,#fffaf3_34%,#e7d1b1_100%)] dark:bg-[linear-gradient(120deg,rgba(255,255,255,0.04)_0_1px,transparent_1px_100%),linear-gradient(180deg,var(--background)_0%,var(--card)_45%,var(--background)_100%)]"
      style={{ fontFamily: bodyFont }}
    >
      <TablePicker
        open={!isTakeaway && !state.tableId}
        tables={tables}
        onSelect={(value) => dispatch({ type: "table", value })}
      />
      <div className="relative mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-5 lg:px-8 lg:py-6">
        <CustomerOrderHeader
          title="Cashier order"
          subtitle={
            isTakeaway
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
          <CustomerCartPanel
            mode="cashier"
            tableName={isTakeaway ? "Takeaway order" : tableName}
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
            checkoutLabel={isTakeaway ? "Pay and send to kitchen" : undefined}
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
        </div>
      </div>
      <CustomerModifierModal
        open={state.modifierOpen}
        product={state.selectedProduct}
        baristas={baristas}
        onClose={() => dispatch({ type: "modifierClose" })}
        onConfirm={confirmModifiers}
      />
      <CustomerCartSheet
        mode="cashier"
        tableName={isTakeaway ? "Takeaway order" : tableName}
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
        checkoutLabel={isTakeaway ? "Pay and send to kitchen" : undefined}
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
    </main>
  );
}
