# Query optimization continuation

Continue in batches of five workload families on the existing draft PR branch. Inspect current code before changing a recorded query: historical shapes and platform-managed SQL may not belong to the current application. Retaining a suitable query is an acceptable disposition; do not invent changes to meet a quota.

## Completed work

The first implementation shares nonfinancial admin counts, removes a duplicate public-menu existence probe, defers scheduler run counts until after a claim, avoids disabled scheduler leases and narrows gateway status reads.

The second batch changes three of the five reviewed families:

1. Public-menu ranking shares paid-sales scores for 30 seconds per warm process and eligible product set. Prices and availability remain live. Concurrent requests coalesce and failures are retried.
2. Admin dashboard day/week windows share one live weekly order query. Existing Decimal values and Nairobi reporting boundaries are preserved.
3. Payment-review counts share one SQL statement. Authorization and private/no-store responses remain. Staff notifications skip order lookups when there are no related order IDs.
4. Profile resolution retains request-scoped caching and live authorization; no further change was justified.
5. Supplier directory counts remain live; the page uses all three counts. Further changes require representative plan/scale evidence.

The third batch completes the remaining five application-family dispositions:

1. Enabled supplier scheduling now performs one read-only due-work preflight. When no work is due, it skips the four stage scans, including the empty purchase-order/PDF relation load. Mutating stages keep their existing status predicates, schedule checks, transactional claims and delivery deduplication.
2. The cashier loads active tables once with the same OPEN dine-in order filter, then partitions occupied and available tables in memory. This removes the separate existence and absence reads without sharing operational state between requests.
3. Purchase-order item loading remains live when a PDF, invoice or history view needs it. The scheduler fast path removes its demonstrated empty polling load; the required document/accounting paths and their ordering remain unchanged.
4. The dashboard due-bill read now uses the existing status-and-due-date predicate through tomorrow. A bill with installments stores its earliest installment due date, so the query still loads every installment for an eligible bill and the existing summary continues to exclude future or paid portions.
5. Recent activity and stock-alert reads are retained. Their small limits and existing created-time or alert indexes are appropriate at the observed scale; the recently updated product read lacks enough representative scale evidence to justify a schema change. Operational stock remains live and uncached.

## Validation

- Six new cases; 31 focused tests passed, including SQL eligibility/auth, cache concurrency/expiry/failure and 36 reporting-boundary scenarios.
- Batch 3 adds three cases for the single scheduler preflight, one-read cashier partition, and partial/future installment math. Its focused regression set passed 38 tests.
- Full suite: 400 passed, one inventory-date assertion failed. The identical failure was reproduced on the unchanged starting branch.
- After Batch 3, the full suite passed 403 tests with the same one inventory-date assertion at `tests/integration/inventory-movement-dates.test.mjs:300`; the three additional passes are the new Batch 3 cases.
- Prisma generation, TypeScript, changed-file ESLint and production webpack build passed using local-only placeholder configuration.
- Formatting passed for modified application source, menu tests, the new integration file and this checkpoint. The existing review test's surrounding formatting was retained.
- Tests used `node --import tsx --test` because the environment blocks the tsx CLI IPC pipe.

These checks establish behavior and fewer query calls; they do not establish a production latency improvement. No deployment or hosted database changes were performed. Detailed operational evidence is retained privately.

## Application backlog status

All application families selected from the cumulative inventory now have an optimization or an evidence-based retention decision. Historical cumulative entries remain recorded, and platform-managed inspection SQL, hosted scheduler invocation, production-only index decisions and the hosted cafeteria-aware port remain outside this code-only draft PR.

Any future continuation must start from new production evidence or an explicit decision about those production-only areas. Preserve authorization, tenancy, accounting and concurrency guarantees; do not cache financial or operational state to reduce query counts. Any cafeteria-aware port must first reconcile the hosted ownership fields and scope reads and caches by the resolved cafeteria.

Keep the PR open and draft for manual review. Do not change main, deploy, force-push, alter hosted data/schema/policies/functions/cron, reset production statistics, weaken tests or overwrite others' commits. Stop continuation when the application backlog is dispositioned or further progress requires access or a user decision. Historical cumulative statistics do not disappear when application code changes.
