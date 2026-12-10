# Cashier structural refactor implementation report

## Checkout and boundaries

- Branch: `refactor/cashier-file-structure`; baseline commit `10415a1b01df0089d36cda1ab8cfee6b7a7f32ae`.
- Worktree: `/workspace/POS-_SYSTEM.git/.codex/worktrees/cashier-refactor`.
- The initial environment had no checkout. A bare clone and clean task worktree were created; after reading `AGENTS.md`, the worktree was relocated under the repository's `.codex/worktrees/` directory with `git worktree move`. Branch and HEAD were preserved. No pre-existing edits were present.
- No changes to main, routes/URLs, HTTP methods, database schema/migrations, dependencies/lockfile or environment files. Related non-cashier edits only update imports to moved modules.
- The user clarified that existing code must be retained, so no unused source module was removed. Git may display deletions/additions for extractions; the implementation code was moved into the listed owners. The legacy client and commented-out dashboard block are retained.
- The user subsequently requested a draft PR; only the task branch is to be committed/pushed for that PR. Nothing is merged.

## Changes by workflow

- Dashboard: page → `getCashierDashboard()` → original parallel Prisma reads. Notice text moved verbatim to named functions. Existing subtraction/zero floor moved into shared `calculateOutstandingBalance()` with no rounding added. Existing grouping, table totals, UI classes, links, transfer form and live sync are preserved in composed server components.
- Tables: existing check and transfer modules moved under `tables/`; transaction body, sorted table/payer locking, validation, request/deferral relocation and revalidation remain intact. The existing transfer action continues to authorize and handle redirect/analytics side effects as before (transfer has no added event).
- Receipts: authorized query moved to `getPaidOrderReceipts()`; page is a server adapter to the receipt UI/search form. Paid-only selection, numeric search behavior including existing `#0` truthiness, business-day/all-time scope, descending closure date, limit 50 and print links are unchanged.
- Payments: existing state and request functions moved to `useCashierPayment()`; dialog now composes request-entry and receipt-selection UI. Existing shared services retain all allocation, locking and matching rules. GET batch query/DTO moved into `getCashierPaymentRequests()` with its exact cashier-ID filter. Other receipt APIs already delegate to shared services and remain intact.
- Dine-in/takeaway: one shared experience still renders the existing customer menu/cart/modifier components and uses waiter cart/data hooks. Existing reducer, desktop/media-query handling and submission code moved unchanged to `useCashierOrder()`; picker markup moved to `TablePicker`. The order-table query retains the selected occupied-table exception. Its existing ORDER_CREATE check is now awaited inside the read boundary before Prisma, rather than launched alongside it; authorized query results and submission semantics are unchanged.
- Customer checkout: request/state code moved unchanged to `useCustomerCheckouts()`; checkout card and receipt picker contain existing markup. Fulfillment board is a byte-identical move. The API's original parallel reads are now named `getCustomerCheckoutReview()`; parsing/JSON conversion/cache headers and shared finalization/assignment remain in their original boundaries.
- Compatibility: both manager redirects and their forwarded parameters are unchanged. Manager undo actions actively use the original cashier undo module; its location and all legacy actions remain intact. Repository-wide searches found no exports/consumers of `CashierOrderClient`, and no consumers/exports of the legacy cashier waiter-order actions; both are retained, not deleted.

## Before and after folders

Cashier routes and API segments are unchanged. Their complete tree and every source responsibility are in [the navigation guide](../src/lib/cashier/README.md).

Before:

```text
src/components/cashier/
├── CashierLiveSync.tsx
├── CashierOrderClient.tsx
├── CashierOrderExperience.tsx
├── CashierPageSkeleton.tsx
├── CashierPaymentDialog.tsx
├── CustomerCheckoutReview.tsx
└── CustomerFulfillmentBoard.tsx

src/lib/cashier/
├── cashier-business-day.ts
├── cashier-order-item-undo.ts
├── table-checks.ts
├── table-transfer-validation.ts
└── table-transfer.ts

src/hooks/cashier/  (did not exist)
```

After:

```text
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

src/lib/payments/payment-balance.calculations.ts
```

## Move/extraction mapping

Paths below are relative to `src/`; no source module was dropped as unused.

| Before                                            | After / reason                                                                                                                                                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/cashier/CashierLiveSync.tsx`          | `components/cashier/shared/CashierLiveSync.tsx`; byte-identical feature organization                                                                                                                                    |
| `components/cashier/CashierPageSkeleton.tsx`      | `components/cashier/shared/CashierPageSkeleton.tsx`; byte-identical loading UI                                                                                                                                          |
| `components/cashier/CashierOrderClient.tsx`       | `components/cashier/order/CashierOrderClient.tsx`; byte-identical retained legacy code                                                                                                                                  |
| `components/cashier/CashierOrderExperience.tsx`   | `components/cashier/order/CashierOrderExperience.tsx`, `TablePicker.tsx`, `hooks/cashier/useCashierOrder.ts`; separate UI from unchanged state/requests                                                                 |
| `components/cashier/CashierPaymentDialog.tsx`     | `components/cashier/payments/{CashierPaymentDialog,PaymentRequestForm,PaymentReceiptsList}.tsx`, `hooks/cashier/useCashierPayment.ts`; separate dialog/steps from unchanged interactions                                |
| `components/cashier/CustomerCheckoutReview.tsx`   | `components/cashier/customer-checkouts/{CustomerCheckoutReview,CustomerCheckoutCard,CheckoutReceiptPicker}.tsx`, `hooks/cashier/useCustomerCheckouts.ts`; separate review selections and request state                  |
| `components/cashier/CustomerFulfillmentBoard.tsx` | `components/cashier/customer-checkouts/CustomerFulfillmentBoard.tsx`; byte-identical move                                                                                                                               |
| `lib/cashier/table-checks.ts`                     | `lib/cashier/tables/table-checks.ts`; byte-identical shared check behavior                                                                                                                                              |
| `lib/cashier/table-transfer.ts`                   | `lib/cashier/tables/table-transfer.service.ts`; unchanged workflow plus server-only marker/import update                                                                                                                |
| `lib/cashier/table-transfer-validation.ts`        | `lib/cashier/tables/table-transfer.validation.ts`; byte-identical invariants                                                                                                                                            |
| Dashboard page internals                          | `lib/cashier/dashboard/{dashboard.service,dashboard.queries}.ts`, `lib/cashier/shared/cashier-status-messages.ts`, `components/cashier/dashboard/{CashierDashboard,OpenTableCard,TableCheckCard,TableTransferForm}.tsx` |
| Receipt page internals                            | `lib/cashier/receipts/receipts.queries.ts`, `components/cashier/receipts/{CashierReceipts,ReceiptSearchForm}.tsx`                                                                                                       |
| Order-picker page query                           | `lib/cashier/tables/table.queries.ts:getCashierOrderTables()`                                                                                                                                                           |
| Payment-request GET query and view mapping        | `lib/cashier/payments/payment-requests.queries.ts:getCashierPaymentRequests()`                                                                                                                                          |
| Checkout review GET database reads                | `lib/cashier/customer-checkouts/customer-checkouts.queries.ts:getCustomerCheckoutReview()`                                                                                                                              |
| Unrounded dashboard/listing subtraction           | `lib/payments/payment-balance.calculations.ts:calculateOutstandingBalance()`; same zero floor, caller arithmetic and precision                                                                                          |

`lib/cashier/cashier-business-day.ts` and `cashier-order-item-undo.ts` keep their original paths for cross-role consumers. Shared payment/order/auth/staff services remain authoritative outside cashier. No candidate-only wrappers/barrels/types files were added. No new client-side fetches or effects were introduced; all existing timer values and cleanup are preserved. No performance improvement is claimed.

## Major file sizes

Counts use newline counts (`wc -l`), and exclude extracted collaborators from the after column. This is redistribution, not removal of behavior.

| Entry point / component                           | Before | After | Extracted collaborators                                                     |
| ------------------------------------------------- | -----: | ----: | --------------------------------------------------------------------------- |
| `app/cashier/page.tsx`                            |    409 |    10 | Dashboard service/query, status functions, dashboard/table/check/form views |
| `app/cashier/receipts/page.tsx`                   |    156 |    10 | Paid receipt query, receipt UI and search form                              |
| `app/cashier/order/page.tsx`                      |     47 |    16 | Authorized table query                                                      |
| `components/cashier/CashierPaymentDialog.tsx`     |    700 |    58 | Payment hook, request form and receipt list                                 |
| `components/cashier/CashierOrderExperience.tsx`   |    523 |   160 | Order hook and table picker                                                 |
| `components/cashier/CustomerCheckoutReview.tsx`   |    411 |   160 | Checkout hook, checkout card and receipt picker                             |
| `components/cashier/CashierOrderClient.tsx`       |    633 |   633 | Retained intact                                                             |
| `components/cashier/CustomerFulfillmentBoard.tsx` |    101 |   101 | Retained intact                                                             |

## Validation

No database credentials were present or copied. Tests inspected before execution use pure code, isolated adapters or PGlite; no production service was accessed. See the coverage limits below.

| Command / check                                                                   | Actual outcome                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git status/branch/worktree/HEAD; repository-wide `rg` and `git ls-files`          | Clean task worktree at baseline; all imports/callers inventoried; root AGENTS.md is the only applicable agent file                                                                                                                                      |
| `npm ci --ignore-scripts` in task worktree                                        | Passed, installed the existing lockfile into a physical node_modules; no lockfile/dependency changes                                                                                                                                                    |
| `npm run prisma:generate`                                                         | Initial sandbox download denied; network-enabled retry passed; generated only ignored client artifacts                                                                                                                                                  |
| Baseline `npx tsc --noEmit`                                                       | Passed                                                                                                                                                                                                                                                  |
| Baseline `npm run lint`                                                           | Passed, 0 errors / 55 existing warnings                                                                                                                                                                                                                 |
| Baseline `npm test`                                                               | Sandbox blocked tsx IPC; equivalent `node --import tsx --test tests/unit/*.test.ts tests/integration/*.test.ts tests/integration/*.test.mjs tests/e2e/*.spec.ts` ran: 68 file entries pass, 1 fails (Daily Cash timezone assertion)                     |
| Intermediate focused checks                                                       | TypeScript initially found a moved validation import and missing moved formatter; corrected. Equal-split source-location test initially pointed at the old owner; updated to the form/hook without changing behavioral assertions                       |
| `npm test` with supported IPC/network access                                      | 391 tests passed / 1 failed, exactly the same Daily Cash assertion; no skipped tests. Included the first seven new cashier characterization tests and isolated migration tests                                                                          |
| `node --import tsx tests/unit/cashier-architecture.test.ts` after final additions | 8 passed / 0 failed, including table-total relocation and retained batch-ownership behavior                                                                                                                                                             |
| `TZ=Africa/Nairobi node --import tsx tests/unit/daily-cash.test.ts`               | 18 passed / 0 failed; identifies the baseline failure as local-timezone dependent, without editing its code                                                                                                                                             |
| Final `npm run lint`                                                              | Passed, 0 errors / 55 warnings, matching baseline                                                                                                                                                                                                       |
| Final `npx tsc --noEmit`                                                          | Passed after sequential Next type generation; also passed during the webpack build                                                                                                                                                                      |
| `npm run build`                                                                   | Sandbox cannot fetch existing Google Inter font                                                                                                                                                                                                         |
| Network-enabled `npm run build`                                                   | Turbopack worker fails creating/binding a local port (EPERM), before app validation completes                                                                                                                                                           |
| `npm run build -- --webpack`                                                      | Compiled successfully and passed TypeScript; page-data collection stopped on missing DATABASE_URL in the existing /api/GET/Category route. No database was configured or contacted                                                                      |
| Temporary AST extraction comparison against baseline `10415a1`                    | All three hooks' state/request statement ASTs match their original component bodies after excluding return plumbing/format-only parentheses; six simple moves are byte-identical                                                                        |
| Temporary normalized React SSR comparison against baseline `10415a1`              | Dashboard with partial table payment, empty receipt search, equal-split payment form, initial checkout review and order/table-picker markup match. Shared UI/auth/data are adapters; class order/whitespace normalized. This is not a real browser test |
| `git diff --check`, stale-path and final Git checks                               | Passed whitespace/stale-import checks; task branch only, no unrelated files                                                                                                                                                                             |

Full tests were run before the final table-total relocation and ownership characterization addition; the focused cashier tests and TypeScript are rerun for those final changes. A concurrent typecheck during a build also encountered missing transient `.next/types` files; the final check runs sequentially after build/type generation.

### Coverage limits by workflow

- Dashboard, money/date boundaries, search/query selection, notice priority and batch cashier-ID filtering: direct/pure and adapter characterization coverage. The tests do not prove PostgreSQL row-lock execution.
- Transfer: existing invariant and transaction-adapter tests passed, including sorted table/payer lock order and partial requests. Real PostgreSQL contention/concurrent browser submission not run.
- Shared payment split/lines/matching, customer checkout review/assignment and receipt access: existing tests passed. Migration/constraint tests use isolated PGlite. Full live payment provider, kitchen routing and retry workflows were not exercised.
- Dine-in/takeaway, receipt printing, fulfillment, live timers and undo: code retained/moved with static and applicable unit checks. No configured authenticated app/database was available for end-to-end execution.
- UI initial SSR markup checked with adapters; mobile/tablet/desktop screenshots, dialog keyboard/focus, accessibility and actual printing were not run. `tests/e2e/cashier-flow.spec.ts` is an empty placeholder, not browser coverage.
- Permissions: existing permission/receipt-access tests and dashboard auth-before-read test passed; protected API guards are retained. Cafeteria-A/B isolation cannot be claimed because cashier entities in this schema have no tenant columns/context. Inventory's separate optional cafeteria context is outside this task.

## Findings intentionally not fixed

| Severity                     | Evidence / implication                                                                                                                                                                                                                                                                                                                                                                                                                         | Suggested separate change                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Medium: batch ownership      | `src/lib/payments/cashier-payment-requests.ts:createPaymentRequestBatch()` performs both idempotency lookups by batchKey alone and returns an existing batch before checking its cashier/table. A caller with another cashier's batch key can receive that batch through POST. New characterization demonstrates the current behavior; random keys reduce guessability but are not an authorization check. The service body is unchanged here. | Bind retries to authenticated cashier and table, with explicit contract/error and concurrency tests.          |
| Low: receipt pagination      | Checkout listing parses receiptPage, but the existing receipt query has no skip and takes 100; hasMoreReceipts is computed as length > 100 and is consequently false. Preserved verbatim.                                                                                                                                                                                                                                                      | Implement compatible receipt pagination with query/route/UI tests in a separate fix.                          |
| Low: timezone-dependent test | `tests/unit/daily-cash.test.ts:26` constructs local-time Date values but expects a Nairobi-boundary result; fails in UTC and passes with TZ=Africa/Nairobi.                                                                                                                                                                                                                                                                                    | Use explicit timezone instants or a documented test timezone.                                                 |
| Deployment scope limitation  | Cashier Table/Order/Staff models have no tenant ownership fields in this repository. Existing cashier queries/services have no equivalent to inventory's optional cafeteria context. No production multi-tenant behavior was tested or changed.                                                                                                                                                                                                | Verify actual deployment schema/RLS and scope requirements before claiming cross-cafeteria cashier isolation. |
| Test gap                     | Cashier E2E file contains only export {}; integration API order/product placeholders are also empty.                                                                                                                                                                                                                                                                                                                                           | Add isolated, authenticated browser workflow coverage separately.                                             |

No financial rounding/allocation, feature flag, permission set, status transition or database fix was bundled into this structural change. A full production build and live browser/database verification remain environmental limitations, not claimed successes.

## Delivery state

Task changes are committed locally for the user-requested draft PR on `refactor/cashier-file-structure`. The final task response records the commit, push and PR outcome. Main is unchanged; no merge was performed.
