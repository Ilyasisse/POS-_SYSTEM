# Cashier V1 and V2

Cashier sign-in opens `/cashiers/v1`. V1 submits table-free dine-in orders and matches each unpaid order to one exact-value SAHAL/GOLIS transfer. `/cashiers` retains table-based V2; legacy `/cashier` URLs redirect with their query parameters preserved.

## Operation

- Todayâ€™s balance is the negative unpaid amount for orders created in the current Nairobi business day (07:00â€“05:00 the following morning). Older unpaid orders and their balance have a separate view.
- New orders are unavailable from 05:00â€“07:00; payment reconciliation continues. The server enforces closing hours independently of the UI.
- The existing MacroDroid endpoint, sender 898 parser, duplicate detection, heartbeat, and customer checkout matching remain in use. V1 selects transfers still unassigned, across dates.
- Unassigned transfers display amount, sender details, time and Tix. Different amounts cannot be applied. Partial, split, cash and automatic V1 settlement are not supported.
- Cashiers act on their own V1 orders. Management uses `/admin/payment-review` to unassign with a reason and apply the released transfer to the correct order.

## Implementation

`src/lib/cashier/v1` owns validation, queries, submission and settlement. V1 APIs are under `/api/cashier/v1`: orders GET/POST, orders/[id] GET, orders/[id]/payments POST, receipts GET and management review GET. The existing manager receipt reverse endpoint accepts `expectedOrderId` for V1 corrections.

Orders have an explicit V1 marker and unique submission key/fingerprint. An advisory lock serializes submission retries before stock movement or kitchen creation. Receipt matching and reversal lock the receipt and order and commit the allocation, order status and audit record together. Payments retain the original cashier; audit records identify the acting manager. Corrections do not repeat kitchen or inventory operations.

## Migration and rollout

1. Review and apply `20261215090000_cashier_v1` before deploying this client, because Prisma reads the added columns.
2. The migration defaults existing orders to non-V1, adds nullable submission and direct receipt assignment fields, and preserves existing table/customer assignments.
3. Deploy the application after the migration. Smoke-test submission, kitchen visibility, exact settlement, manager correction, V2 and legacy redirects.
4. If reverting the application, retain the additive schema and saved V1 records. Do not drop columns containing active orders or assignments.

No hosted migration or deployment is part of this PR. Existing hosted schema/migration history must be checked during release preparation. Physical printer output and actual phone delivery still require an on-site smoke test.

## Local verification

Run `npm ci` and `npm run prisma:generate` in the worktree. Use an isolated loopback PostgreSQL database whose name begins with `cashier_v1`; never point the integration/browser tests at production. Set `CASHIER_V1_TEST_DATABASE_URL` to that database. The browser config runs the application on 3107 and a dedicated local Auth/analytics fixture on 43107. It does not add an application authentication bypass.

Commands:

```powershell
npm test
npm run test:cashier-v1:postgres
npm run test:cashier-v1:browser
npx tsc --noEmit
npm run build
```

PostgreSQL tests cover duplicate submissions/SMS, competing claims across V1/V2/customer checkout, two receipts targeting one order, ownership, exact amounts, reversals and stale corrections, closing hours, older balances and station-free tickets. Browser tests cover ordering, remaining debt, matching, management correction, printing, older debt and redirect compatibility. The Auth fixture and PostgreSQL are local test substitutes; they do not establish live bank delivery.

## Verification on December 16, 2026

- PostgreSQL integration: 14/14 passed; browser workflows: 4/4 passed (desktop and mobile).
- General suite: 390/391 passed. The inventory movement date assertion at `tests/integration/inventory-movement-dates.test.mjs:300` also failed in a clean snapshot of main at `6d4bcec1`.
- TypeScript and production build passed. Scoped changed-source ESLint passed with zero warnings, excluding the inherited unused functions in the relocated V2 action files.
- Full-project ESLint reports 6 errors and 55 warnings. React Doctor changed scope reports zero new errors/warnings; its project score remains 83, below the requested 100 gate. These project-wide findings must be resolved separately before claiming all quality gates are green.
- No hosted migration or deployment was performed. Live MacroDroid delivery and physical printer output remain unverified.
