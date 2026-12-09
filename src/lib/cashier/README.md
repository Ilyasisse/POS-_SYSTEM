# Cashier navigation guide

This is the implemented structure, not a proposed tree. Public routes, HTTP methods,
response shapes, styling, payment rules and database schema are retained. Cashier
pages remain server components; the shared cart/menu and financial services retain
ownership outside this feature.

## Routes and data flow

| Route                         | Component / hook                                                                                                                             | Server read or mutation owner                                                                                                                         | Permission                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `/cashier`                    | `dashboard/CashierDashboard` → `OpenTableCard`, `TableCheckCard`, `TableTransferForm`, `payments/CashierPaymentDialog` → `useCashierPayment` | `dashboard/dashboard.service.ts:getCashierDashboard()` → `dashboard.queries.ts:getCashierDashboardTables()`; transfer action → table-transfer service | `ORDER_MANAGE`; payment endpoints enforce `PAYMENT_TAKE` |
| `/cashier/order`              | `order/CashierOrderExperience`, `TablePicker` → `useCashierOrder`                                                                            | `tables/table.queries.ts:getCashierOrderTables()`; shared `/api/orders/table` POST                                                                    | `ORDER_CREATE`                                           |
| `/cashier/takeaway`           | Same order experience/hook with `TAKEOUT`                                                                                                    | Shared `/api/orders` POST; existing immediate payment/kitchen flow                                                                                    | `ORDER_CREATE`                                           |
| `/cashier/receipts`           | `receipts/CashierReceipts`, `ReceiptSearchForm`                                                                                              | `receipts/receipts.queries.ts:getPaidOrderReceipts()`; print link `/print/orders/[id]`                                                                | `ORDER_VIEW_ALL`                                         |
| `/cashier/customer-checkouts` | `CustomerCheckoutReview` → `CustomerCheckoutCard`, `CheckoutReceiptPicker`, `useCustomerCheckouts`; `CustomerFulfillmentBoard`               | Cashier checkout API → query/shared checkout service; shared `/api/staff/customer-fulfillment` GET/PATCH                                              | `PAYMENT_TAKE`                                           |
| `/cashier/reports`            | Redirect only                                                                                                                                | `/manager/reports`, forwarding `waiterId` and `date`                                                                                                  | Cashier layout, then destination permissions             |
| `/cashier/waiter-orders`      | Redirect only                                                                                                                                | `/manager/waiter-orders`, forwarding `waiterId`                                                                                                       | Cashier layout, then destination permissions             |

Component paths above are relative to `src/components/cashier/`, hooks to
`src/hooks/cashier/`, and feature query/service paths to `src/lib/cashier/`.
`layout.tsx` retains the shared `ORDER_MANAGE` staff shell. Protected reads also
have their existing permission boundary in the service/query or API handler.
The order-table read now waits for its existing `ORDER_CREATE` guard before Prisma.

### Existing HTTP contracts

| URL under `/api/cashier`          | Methods / boundary                                                                         | Implementation                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `/payment-requests`               | POST: `PAYMENT_TAKE`, 401/400; GET: same guard, missing batch 400                          | POST `createPaymentRequestBatch()` and unchanged analytics/DTO; GET `getCashierPaymentRequests(batchKey, cashierId)`, `ok`/`requests` DTO |
| `/payment-receipts`               | GET: payment-taking or receipt-management permission; 401; force-dynamic                   | `listMobileMoneyReceipts()`; existing receipt DTO and `canManage`                                                                         |
| `/payment-receipts/[id]/assign`   | POST: payment-taking permission; 401/400                                                   | `assignMobileMoneyReceipt()`; `ok`, `status`, `paidAmount`, `remainingAmount`                                                             |
| `/customer-checkouts`             | GET: payment-taking or receipt-management permission; 401; force-dynamic, private/no-store | `getCustomerCheckoutReview()`; existing checkout/receipt arrays, flags, Decimal conversions                                               |
| `/customer-checkouts/[id]/assign` | POST: same read guard; invalid receipt 400, assignment conflict 409                        | `assignCustomerCheckoutReceipt()`; existing manager exception permission and review reason                                                |
| `/customer-checkouts/[id]/retry`  | POST: same read guard; 401                                                                 | `finalizeCustomerCheckout()`; existing `{ ok: Boolean(order) }`                                                                           |

These APIs still call shared payment services directly. Manager receipt reversal
continues to use `/api/manager/payment-receipts/[id]/reverse` and its own server
permission checks. No cashier privilege was added.

## Where do I find it?

| Question                                         | Exact path and symbol                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outstanding balance?                             | `src/lib/payments/payment-balance.calculations.ts` — `calculateOutstandingBalance(total, paid)`; unrounded subtraction with zero floor. Dashboard and payment-request listing use it. Settlement services retain their existing per-payment cent conversions, allocation and rounding; do not substitute display math there. |
| Equal bill split?                                | `src/lib/payments/equal-bill-split.ts` — `splitBillEqually()`; feature flag in `equal-bill-split-flag.ts:canShowEqualBillSplit()`                                                                                                                                                                                            |
| Open/available tables?                           | `src/lib/cashier/dashboard/dashboard.queries.ts` — `getCashierDashboardTables()`; order picker exception in `tables/table.queries.ts:getCashierOrderTables()`                                                                                                                                                                |
| Check identities/grouping/closure?               | `src/lib/cashier/tables/table-checks.ts` — `resolveTableCheckIdentity()`, `groupCashierOpenOrders()`, `closeSettledTableChecks()`                                                                                                                                                                                            |
| Table transfer?                                  | `src/lib/cashier/tables/table-transfer.service.ts` — `transferOpenTableService()`; form adapter `src/app/cashier/actions.ts:transferOpenTableServiceFromCashier()`                                                                                                                                                           |
| Transfer allowed?                                | `src/lib/cashier/tables/table-transfer.validation.ts` — `assertTableTransferAllowed()`                                                                                                                                                                                                                                       |
| Business day?                                    | `src/lib/cashier/cashier-business-day.ts` — `getCashierBusinessDayRange()`, `formatCashierBusinessDayRange()`; Africa/Nairobi 07:00 to next-day 05:00, rolling date before 07:00                                                                                                                                             |
| Mobile-money receipt day?                        | Same file — `getPaymentReceiptBusinessDayRange()`; 07:00 to next-day 07:00, intentionally distinct                                                                                                                                                                                                                           |
| Paid order receipt search?                       | `src/lib/cashier/receipts/receipts.queries.ts` — `getPaidOrderReceipts()`; PAID only, current cashier day or all-time, numeric/# search, closed date descending, limit 50                                                                                                                                                    |
| Receipt generation/printing?                     | `src/lib/orders/get-order-receipt.ts:getOrderReceipt()`, `build-receipt-data.ts:buildReceiptData()`, `receipt-print.ts:prepareThermalReceiptForPrint()`; `src/app/print/orders/[id]/page.tsx`                                                                                                                                |
| Request lines?                                   | `src/lib/payments/payment-request-lines.ts` — `preparePaymentRequestLines()`                                                                                                                                                                                                                                                 |
| Payment request batch?                           | `src/lib/payments/cashier-payment-requests.ts` — `createPaymentRequestBatch()`; table locking, batch retry, cent balance and deferral stay together                                                                                                                                                                          |
| Request listing?                                 | `src/lib/cashier/payments/payment-requests.queries.ts` — `getCashierPaymentRequests()`; batch AND authenticated cashier filter                                                                                                                                                                                               |
| Mobile-money receipt assignment/reversal?        | `src/lib/payments/mobile-money-receipts.ts` — `assignMobileMoneyReceipt()`, `reverseMobileMoneyReceipt()`; existing transaction/lock order stays there                                                                                                                                                                       |
| Customer checkout finalization/receipt matching? | `src/lib/payments/customer-checkout.ts` — `finalizeCustomerCheckout()`, `assignCustomerCheckoutReceipt()`, `autoMatchCustomerReceipt()`; name/phone rules in `customer-ussd.ts`                                                                                                                                              |
| Checkout review data?                            | `src/lib/cashier/customer-checkouts/customer-checkouts.queries.ts` — `getCustomerCheckoutReview()`; API remains the auth boundary                                                                                                                                                                                            |
| Cart/order submission?                           | `src/hooks/cashier/useCashierOrder.ts` — `useCashierOrder()`, local `sendOrder()`; reuses `src/hooks/waiter/useWaiterCart.ts:useWaiterCart()` and `useWaiterData.ts:useWaiterData()`; `/api/orders/table` and `/api/orders` POST remain authoritative                                                                        |
| Payment UI/state?                                | `src/components/cashier/payments/CashierPaymentDialog.tsx`, `PaymentRequestForm.tsx`, `PaymentReceiptsList.tsx`; `src/hooks/cashier/useCashierPayment.ts:useCashierPayment()` owns refresh/startChecks/assignReceipt/reverseReceipt interactions                                                                             |
| Checkout UI/state?                               | `src/components/cashier/customer-checkouts/CustomerCheckoutReview.tsx`, `CustomerCheckoutCard.tsx`, `CheckoutReceiptPicker.tsx`; `src/hooks/cashier/useCustomerCheckouts.ts:useCustomerCheckouts()` owns refresh/submit/retry                                                                                                |
| Fulfillment?                                     | `src/components/cashier/customer-checkouts/CustomerFulfillmentBoard.tsx`; existing shared staff fulfillment API/service                                                                                                                                                                                                      |
| Live sync?                                       | `src/components/cashier/shared/CashierLiveSync.tsx` — `CashierLiveSync()`; visible-page refresh every 10s with 500ms debounce and cleanup. Payment hook polls every 2.5s only while open with a batch; checkout/fulfillment poll every 5s with existing visibility behavior.                                                 |
| Status notice priority?                          | `src/lib/cashier/shared/cashier-status-messages.ts` — `getPaymentStatusMessage()`, `getTransferStatusMessage()`, `getOrderStatusMessage()`; `getCashierDashboard()` preserves payment → transfer → order priority                                                                                                            |
| Deletion/undo?                                   | Live exports `src/app/manager/waiter-orders/actions.ts:deleteWaiterOrderItem()`, `restoreDeletedWaiterOrderItem()`, `discardDeletedWaiterOrderItem()`; cookie snapshots `src/lib/cashier/cashier-order-item-undo.ts:parseDeletedOrderItemSnapshots()`                                                                        |
| Legacy code?                                     | `src/app/cashier/waiter-orders/actions.ts` retains non-exported historical actions; `src/app/cashier/actions.ts` retains non-exported `payOpenTableOrdersFromCashier()`; `src/components/cashier/order/CashierOrderClient.tsx` retains the unexported, unreferenced client. Nothing was removed as unused.                   |

## Ownership and boundaries

Shared payment/order/auth/staff modules stay outside cashier because they serve
manager, waiter, kitchen, customer and print flows too. Moving them here would
invert ownership or duplicate authoritative behavior. The business-day and undo
modules keep their original paths because other domains consume them.

Queries/services import `server-only`. Dashboard and receipt view data stays
between server components, so Prisma Decimal, Date and Map values are not passed
into client components. The payment dialog receives scalar table ID/name/amount
and flag props; order UI receives table ID/name strings. JSON API conversions stay
at their existing boundaries. Hooks contain UI state and request orchestration,
not Prisma queries or authoritative settlement rules. Existing cart/modifier UI is
reused without new requests or duplicated state.

This checkout's Prisma schema has no cafeteria/tenant ownership columns on cashier
entities. The refactor preserves existing scope and cashier-ID filtering; it does
not invent tenant ownership or claim cross-tenant isolation. A deployment with
additional ownership/RLS requirements needs a separate verified scope audit.

Put new code in a page for route orchestration, `.queries.ts` for reads,
`.service.ts` for business workflows/transactions, `.calculations.ts` for pure
math, `.validation.ts` for invariants, `use*.ts` for coherent client interactions,
and a feature component for UI. Keep route/action authorization, HTTP contracts,
analytics and invalidation explicit. Do not add pass-through wrappers or duplicate
shared financial functions merely to fit this tree.

## Actual folder tree

```text
src/app/cashier/
├── customer-checkouts/
│   └── page.tsx
├── order/
│   └── page.tsx
├── receipts/
│   └── page.tsx
├── reports/
│   └── page.tsx
├── takeaway/
│   └── page.tsx
├── waiter-orders/
│   ├── actions.ts
│   └── page.tsx
├── actions.ts
├── layout.tsx
├── loading.tsx
└── page.tsx

src/app/api/cashier/
├── customer-checkouts/
│   ├── [id]/
│   │   ├── assign/
│   │   │   └── route.ts
│   │   └── retry/
│   │       └── route.ts
│   └── route.ts
├── payment-receipts/
│   ├── [id]/
│   │   └── assign/
│   │       └── route.ts
│   └── route.ts
└── payment-requests/
    └── route.ts

src/components/cashier/
├── customer-checkouts/
│   ├── CheckoutReceiptPicker.tsx
│   ├── CustomerCheckoutCard.tsx
│   ├── CustomerCheckoutReview.tsx
│   └── CustomerFulfillmentBoard.tsx
├── dashboard/
│   ├── CashierDashboard.tsx
│   ├── OpenTableCard.tsx
│   ├── TableCheckCard.tsx
│   └── TableTransferForm.tsx
├── order/
│   ├── CashierOrderClient.tsx
│   ├── CashierOrderExperience.tsx
│   └── TablePicker.tsx
├── payments/
│   ├── CashierPaymentDialog.tsx
│   ├── PaymentReceiptsList.tsx
│   └── PaymentRequestForm.tsx
├── receipts/
│   ├── CashierReceipts.tsx
│   └── ReceiptSearchForm.tsx
└── shared/
    ├── CashierLiveSync.tsx
    └── CashierPageSkeleton.tsx

src/hooks/cashier/
├── useCashierOrder.ts
├── useCashierPayment.ts
└── useCustomerCheckouts.ts

src/lib/cashier/
├── customer-checkouts/
│   └── customer-checkouts.queries.ts
├── dashboard/
│   ├── dashboard.queries.ts
│   └── dashboard.service.ts
├── payments/
│   └── payment-requests.queries.ts
├── receipts/
│   └── receipts.queries.ts
├── shared/
│   └── cashier-status-messages.ts
├── tables/
│   ├── table-checks.ts
│   ├── table-transfer.service.ts
│   ├── table-transfer.validation.ts
│   └── table.queries.ts
├── README.md
├── cashier-business-day.ts
└── cashier-order-item-undo.ts
```

## Complete cashier-owned source inventory

| File under `src/`                                                    | Responsibility                                                                            |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `app/cashier/actions.ts`                                             | Existing transfer form action, redirect/revalidation and retained dormant payment action. |
| `app/cashier/customer-checkouts/page.tsx`                            | Authorize and compose review/fulfillment views.                                           |
| `app/cashier/layout.tsx`                                             | Existing ORDER_MANAGE staff shell and role navigation.                                    |
| `app/cashier/loading.tsx`                                            | Existing loading boundary using shared cashier skeleton.                                  |
| `app/cashier/order/page.tsx`                                         | Resolve table URL selection and load picker options.                                      |
| `app/cashier/page.tsx`                                               | Dashboard route; calls getCashierDashboard and renders its server view.                   |
| `app/cashier/receipts/page.tsx`                                      | Route paid receipt search data into server UI.                                            |
| `app/cashier/reports/page.tsx`                                       | Compatibility manager reports redirect and query forwarding.                              |
| `app/cashier/takeaway/page.tsx`                                      | Authorize and render shared TAKEOUT experience.                                           |
| `app/cashier/waiter-orders/actions.ts`                               | Retained non-exported legacy deletion/restoration/discard logic.                          |
| `app/cashier/waiter-orders/page.tsx`                                 | Compatibility manager waiter-orders redirect and query forwarding.                        |
| `app/api/cashier/customer-checkouts/[id]/assign/route.ts`            | Authorize checkout receipt assignment/review exceptions.                                  |
| `app/api/cashier/customer-checkouts/[id]/retry/route.ts`             | Authorize and retry shared checkout finalization.                                         |
| `app/api/cashier/customer-checkouts/route.ts`                        | Authorize, parse pagination and serialize checkout review data.                           |
| `app/api/cashier/payment-receipts/[id]/assign/route.ts`              | Authorize, parse and delegate receipt assignment.                                         |
| `app/api/cashier/payment-receipts/route.ts`                          | Authorize and serialize the existing mobile-money receipt list.                           |
| `app/api/cashier/payment-requests/route.ts`                          | Existing cashier auth, batch POST/analytics and scoped GET transport.                     |
| `components/cashier/customer-checkouts/CheckoutReceiptPicker.tsx`    | Existing receipt selection and pagination controls.                                       |
| `components/cashier/customer-checkouts/CustomerCheckoutCard.tsx`     | Existing checkout selection/status and paid-order retry control.                          |
| `components/cashier/customer-checkouts/CustomerCheckoutReview.tsx`   | Compose checkout selection, receipt picker and assignment review.                         |
| `components/cashier/customer-checkouts/CustomerFulfillmentBoard.tsx` | Existing paid-order refresh, pickup and delivery interactions.                            |
| `components/cashier/dashboard/CashierDashboard.tsx`                  | Server dashboard header, notices and occupied-table list.                                 |
| `components/cashier/dashboard/OpenTableCard.tsx`                     | Table summary and composed order/payment/transfer controls.                               |
| `components/cashier/dashboard/TableCheckCard.tsx`                    | Grouped check and round details with existing time formatting.                            |
| `components/cashier/dashboard/TableTransferForm.tsx`                 | Existing table transfer form and available destination options.                           |
| `components/cashier/order/CashierOrderClient.tsx`                    | Retained legacy client with no exports/consumers found.                                   |
| `components/cashier/order/CashierOrderExperience.tsx`                | Existing customer menu/cart/modifier UI wired to cashier state.                           |
| `components/cashier/order/TablePicker.tsx`                           | Existing required table-selection dialog.                                                 |
| `components/cashier/payments/CashierPaymentDialog.tsx`               | Dialog shell and request-versus-receipt step composition.                                 |
| `components/cashier/payments/PaymentReceiptsList.tsx`                | Payer selection, receipt tabs/search, assignment/reversal controls.                       |
| `components/cashier/payments/PaymentRequestForm.tsx`                 | Equal shares, payer rows, payment summary and pay-later controls.                         |
| `components/cashier/receipts/CashierReceipts.tsx`                    | Paid order receipt table, empty state and print links.                                    |
| `components/cashier/receipts/ReceiptSearchForm.tsx`                  | Existing GET search and current-day/all-time controls.                                    |
| `components/cashier/shared/CashierLiveSync.tsx`                      | Existing visibility-aware server refresh/debounce/cleanup.                                |
| `components/cashier/shared/CashierPageSkeleton.tsx`                  | Existing cashier loading skeleton.                                                        |
| `hooks/cashier/useCashierOrder.ts`                                   | Existing reducer, menu/cart/modifier and submission interactions.                         |
| `hooks/cashier/useCashierPayment.ts`                                 | Existing payer state, equal split, polling and receipt requests.                          |
| `hooks/cashier/useCustomerCheckouts.ts`                              | Existing review selection, refresh, assignment and retry state.                           |
| `lib/cashier/README.md`                                              | This route, ownership, operation and source-file navigation guide.                        |
| `lib/cashier/cashier-business-day.ts`                                | Shared cashier and payment-receipt business-day boundaries.                               |
| `lib/cashier/cashier-order-item-undo.ts`                             | Shared undo cookie constants, snapshot types and parser.                                  |
| `lib/cashier/customer-checkouts/customer-checkouts.queries.ts`       | Original checkout and available GOLIS receipt reads in parallel.                          |
| `lib/cashier/dashboard/dashboard.queries.ts`                         | Original parallel occupied/available Prisma table reads.                                  |
| `lib/cashier/dashboard/dashboard.service.ts`                         | Permission, dates, flags, notices, balances, grouping and totals.                         |
| `lib/cashier/payments/payment-requests.queries.ts`                   | Cashier-scoped batch requests and existing numeric balance DTO.                           |
| `lib/cashier/receipts/receipts.queries.ts`                           | Authorized PAID order search and existing business-day filters.                           |
| `lib/cashier/shared/cashier-status-messages.ts`                      | Existing payment, transfer and order notice text/tone mapping.                            |
| `lib/cashier/tables/table-checks.ts`                                 | Existing identity/grouping and settled check closure functions.                           |
| `lib/cashier/tables/table-transfer.service.ts`                       | Existing lock order and atomic order/check/request/deferral relocation.                   |
| `lib/cashier/tables/table-transfer.validation.ts`                    | Existing transfer input, active table and occupancy invariants.                           |
| `lib/cashier/tables/table.queries.ts`                                | Authorized order-picker options with requested-table exception.                           |

The related new shared file `src/lib/payments/payment-balance.calculations.ts`
names the existing display/listing subtraction; it is owned by payments.

## Tests and review notes

- [Cashier extraction characterization](../../../tests/unit/cashier-architecture.test.ts): balance precision, notice priority, auth-before-read, query shapes, partial balances and distinct date boundaries.
- [Check identities and grouping](../../../tests/unit/table-checks.test.ts).
- [Transfer validation and lock-order adapter tests](../../../tests/unit/table-transfer.test.ts).
- [Equal splits](../../../tests/unit/equal-bill-split.test.ts), [flag](../../../tests/unit/equal-bill-split-flag.test.ts), [request lines](../../../tests/unit/payment-request-lines.test.ts).
- [Checkout review](../../../tests/unit/customer-checkout-review.test.ts), [checkout/matching rules](../../../tests/unit/customer-mobile-money-checkout.test.ts), [SMS inbox](../../../tests/unit/macrodroid-payment-inbox.test.ts), [receipt authorization](../../../tests/unit/receipt-access.test.ts).
- [Checkout receipt-claim migration](../../../tests/integration/customer-receipt-assignment-migration.test.mjs) exercises isolated PGlite constraints, not production.
- [Cashier E2E placeholder](../../../tests/e2e/cashier-flow.spec.ts) currently contains only `export {}`. A passing suite does not establish browser workflow coverage.
- [Implementation report](../../../docs/cashier-refactor-report.md) records moves, counts, validation limits and findings deliberately left unchanged.
