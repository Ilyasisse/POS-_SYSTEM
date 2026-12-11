# Production cafeteria ownership failures

## Verified incident snapshot

On 2026-12-10, the 01:50–13:50 UTC window (04:50–16:50 Nairobi) contained:

| Failure                                  | Attempts | Route                                    |
| ---------------------------------------- | -------: | ---------------------------------------- |
| `MobileMoneyReceipt.cafeteriaId` is null |       56 | `POST /api/webhooks/payments/macrodroid` |
| `SchedulerLease.cafeteriaId` is null     |       27 | `GET /api/cron/supplier-order-schedules` |

These are the same failed attempts correlated between Vercel and Supabase, not
counts of distinct payments. Supabase logs covered the full window. Vercel supplied
12-hour aggregates and individual recent records within its Hobby retention window.

Deployed main at `6d4bcec195c795150f83745002e112d9fa6cdf69` did not establish
the transaction-local cafeteria context required by the already-migrated database.

## Runtime and PR dependency

PR #194 targets `feature/cafeteria-domains` (PR #180). The parent supplies the
globally scoped Prisma client, active-cafeteria/domain resolver, restricted runtime
role, row policies and prefixed singleton IDs. Preserve these dependencies.

The scheduler supplies cafeteriaId in the raw lease INSERT and carries the trusted
cron cafeteria through processor transactions and nested writes. Payment ingestion
and reconciliation share an explicitly resolved HTTP cafeteria context. Heartbeat
and gateway status use the same resolver and the existing
`mashallah:macrodroid-898` gateway record. No unscoped operational fallback is added.

## Deployment configuration

For the verified Mashallah installation, set these server-only variables:

```dotenv
MASHALLAH_DOMAIN=mashallahcafe.com
SUPPLIER_ORDER_CRON_CAFETERIA_ID=mashallah
```

The snapshot had an active mashallah cafeteria, no CafeteriaDomain rows, and neither
variable. Payments arrived on mashallahcafe.com; cron and APP_BASE_URL used the
Vercel hosting alias. The cron variable is trusted server configuration; unknown
or inactive IDs fail closed. Request parameters cannot select a tenant. Leave it
unset only when each cafeteria invokes cron through its own registered hostname.

Before release, recheck schema, migration checksums, role membership/grants and
domain routing against the reviewed parent. The historical cafeteria migration is
already applied in production. This PR does not add or replay migrations. Do not
use schema push/reset or blindly replay history to reconcile inherited differences.

The incident snapshot recorded the successful production cafeteria migration checksum
as 223a661c979401e11319aed66a7df3b9061ef223a5862e1bff57ec143a924380.
The inherited SQL file on this branch hashes to
19e789607c491b82163187f009ea1887c2aa99f3279d7c167e0e3830772c7088.
That parent-history discrepancy remains a release prerequisite; this update leaves
schema and migration files unchanged.

## Verification and release

Local validation of PR #194's updated branch:

- Focused scheduler/payment/isolation regressions: 14 passed.
- Prisma generation/validation, TypeScript and changed-file ESLint: passed;
  changed-file ESLint has zero warnings and errors.
- Production Turbopack build: passed with disconnected local placeholder settings;
  this is not verification against production.
- Complete suite under TZ=Africa/Nairobi: 406/407 passed. The unchanged inventory
  timestamp assertion at inventory-movement-dates.test.mjs:300 also fails against
  untouched main source and passes under UTC. No inventory test or implementation
  was changed by this update.

The scheduler/payment CI workflow runs cafeteria-isolation, payment-cafeteria-context,
scheduler-lease-cafeteria, scheduler-lease, and supplier-order-cron-ownership tests.

The payment regression loads real route handlers, payment services and the global
scoped client against isolated PGlite PostgreSQL fixtures. It reproduces an unscoped
NOT NULL failure, then verifies ownership, duplicates, malformed input, authorization,
reconciliation context, heartbeat timestamp preservation, gateway status,
cross-cafeteria rejection and transaction-context cleanup. Auth/provider matching
dependencies are stubbed; no real payments or messages are created.

[Parent-feature validation requirements](../cafeteria-domains.md) still apply.
Local fixtures do not establish that the whole draft parent is production-ready.

After a separately approved release, verify normal scheduler processor counters,
a real heartbeat/status update, a normal incoming receipt and persisted ownership.
Check both log sources for recurrence. Supabase reported 24 successful dispatcher
calls during the window despite downstream failures; dispatcher status is insufficient.
Reconcile historical failed attempts before replaying financial records or messages.

## Separate findings

One PostgREST timeout at 11:46:56 UTC had no identifiable application request;
nearby edge records were successful Auth requests. Its cause remains unconfirmed.

PaymentGatewayStatus had a cafeteria policy but RLS was disabled. This is a separate
database security review, not the cause of these ownership errors:
[Supabase advisory](https://supabase.com/docs/guides/database/database-linter?lint=0007_policy_exists_rls_disabled).
