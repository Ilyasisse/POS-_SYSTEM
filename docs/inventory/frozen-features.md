# Frozen inventory-adjacent features — PR #214

## Why

Mash Allah Cafe currently needs simple physical inventory: staff withdrawals, manual restocking, direct stock corrections and low-stock emails. Recipe deductions, supplier management, purchasing, invoices, recurring orders, purchasing conversions and formal count approvals are paused. Models and existing records are preserved because these features may be useful later.

## What is frozen

- InventoryUnitConversion, RecipeVersion, RecipeIngredient, InventoryCountSession, InventoryCountLine.
- Supplier, SupplierCatalogItem, SupplierPurchaseOrder, SupplierPurchaseOrderItem, SupplierReceiving, SupplierReceivingItem, SupplierBill, SupplierPayment, SupplierPaymentAllocation, SupplierInvoice, SupplierInvoiceItem, SupplierInvoiceInstallment, SupplierInvoiceRecurrence, SupplierInvoiceRecurrenceItem.
- SupplierOrderSchedule, SupplierOrderScheduleRecipient, SupplierOrderRun, SupplierOrderRunRecipient, SupplierOrderResponseItem, SupplierOrderWhatsAppDelivery.
- DailyCashSupplierPayment (supplier payment transactions only).

Each retained model has `@@ignore`. Active-side relationship fields into frozen models have `@ignore`. Physical foreign keys remain; this is deliberate, not a table drop. The existing scalar OrderItem.recipeVersionId is retained for historical orders, including undo/restore. The original SQL migrations and enum definitions remain unchanged.

**Still active:** InventorySupply, InventoryMovement, StockEvent (consolidation and historical reconciliation are a separate task), direct finished-product stock handling, product cost fallback, inventory photos, low-stock and daily digest, and unrelated POS functionality. SupplyDay/SupplyPurchase/SupplyCatalogItem and cash payments against existing supply expenses are separate finance workflows and were deliberately not frozen. SchedulerLease is shared infrastructure and is not changed.

Daily Cash retains a small read-only, tenant-matched historical query for supplier-payment history and outstanding supplier obligations. Neither new payments nor reversing historical supplier payments is permitted. Existing debt is not silently subtracted from required expenses; links, records, funding totals and fingerprints are kept. A read-only warning appears if historical unpaid obligations exist. This is the sole intentional runtime exception for frozen procurement records, not a new supplier-write path.

## Source preservation

- Mixed modules keep the old code as commented blocks marked FROZEN (PR #214), with a brief reason.
- Whole inactive files (routes, pages, server actions, supplier services, tests, workflow, reset scripts) are saved under `docs/frozen-code/<original-path>.frozen`. The first two lines explain the freeze; remove that archive-only header when restoring. Entire inactive Next.js routes are no longer registered. Supplier cron, token, public PDF, webhook and report API entry points intentionally return HTTP 410; never call disabled modules.
- Old procurement tests and destructive inventory-reset maintenance scripts are archived, not run as active functionality. Reset command paths explicitly fail closed. Pure financial validation and historical invoice formatting tests remain where still useful.
- The original implementation is also available at the parent commit of the freeze change. Restore selected files rather than reverting the entire branch. Do not uncomment archived code without reviewing it against the active inventory model and schema.

## Deployment and database freeze (owner approval required)

Ignoring a model is a Prisma Client restriction, **not** a database write lock. No production SQL is executed by this PR. `prisma migrate diff` between the branch before and after ignore annotations should be empty; review it before applying any migration. No table or column drop is part of this change.

1. Rehearse on a staging database restored from an authorized backup. Confirm all 26 tables exist and record count/checksum evidence. Test existing POS, inventory and historical daily cash. Confirm the 3 previously tracked products still enforce their current stock behavior.
2. Stop the existing GitHub scheduler and Vercel recurring invoice cron; the branch removes their schedules, but deployed main continues to run until deployment. Verify the Supabase pg_cron jobs, use the existing `ops/supabase/supplier-order-cron-disable.sql` with owner approval and verify the selected jobs are inactive. Disable outstanding external retries and drain old app instances.
3. Deploy the reviewed branch. Smoke test staff/admin inventory and all paused endpoints. Keep all production data. Avoid deploying if unresolved old payment/receiving workflows need to complete first.
4. Optional database-level protection: after owner approval, execute `ops/supabase/freeze-inventory-features.sql`. It creates row-level and truncate guards on exactly the 26 frozen tables; it does not drop records, modify privileges, or remove foreign keys. Queries remain available for authorized read-only reporting. The triggers also block direct SQL by the Prisma database role under normal PostgreSQL trigger semantics. A database owner can still explicitly disable triggers; do not claim an immutable archive. The trigger can reject cascades into frozen data (e.g. deleting an active product or staff record referenced by history); archive/deactivate records rather than hard-delete. Confirm this behavior before enabling it. Do not turn off RLS or expose frozen data via Data API. Audit existing grants/read policies separately; revoke any inappropriate API access from actual roles while keeping authorized accounting reads.
5. Verify row counts, no writes, 410 responses, low-stock cron still active, and no procurement scheduler traffic. Never run the old reset scripts.

## Reactivation checklist

1. Choose the exact feature and related tables. Review the current package units, decimal precision, tenant ownership, and accounting relationships. Resolve any schema incompatibility.
2. In a new draft PR remove the relevant `@@ignore` and active-side `@ignore` annotations only for models being restored. Do not remove unrelated frozen annotations.
3. Restore required module(s) from the corresponding `.frozen` files or Git; uncomment the mixed-code blocks only after reviewing the new semantics. Add necessary imports (unused imports were removed), restore navigation, routes and tests. Remove temporary 410 responses only when real guarded handlers are ready.
4. Perform a backup, Prisma validate/generate/migration diff, compile, integration and authorization tests. Review database access and tenant isolation. For partial reactivation, remove only the selected tables' two guard triggers; the provided thaw SQL removes **all** PR #214 guards and should only be used when intentionally thawing all of them. No scheduler activation until tested and approved.
5. Reenable approved entry points and scheduling only after deployment and a successful staging rehearsal. Frozen models are not guaranteed to be instantly compatible with future code.

No StockEvent reconciliation, unit conversion migration, field/precision reduction, or production data deletion is included here.
