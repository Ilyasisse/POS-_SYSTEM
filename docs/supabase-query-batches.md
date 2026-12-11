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

## Validation

- Six new cases; 31 focused tests passed, including SQL eligibility/auth, cache concurrency/expiry/failure and 36 reporting-boundary scenarios.
- Full suite: 400 passed, one inventory-date assertion failed. The identical failure was reproduced on the unchanged starting branch.
- Prisma generation, TypeScript, changed-file ESLint and production webpack build passed using local-only placeholder configuration.
- Formatting passed for modified application source, menu tests, the new integration file and this checkpoint. The existing review test's surrounding formatting was retained.
- Tests used `node --import tsx --test` because the environment blocks the tsx CLI IPC pipe.

These checks establish behavior and fewer query calls; they do not establish a production latency improvement. No deployment or hosted database changes were performed. Detailed operational evidence is retained privately.

## Next batch

Inspect these five families, avoiding work already completed:

1. Enabled supplier-run polling: preserve claim, locking and delivery behavior.
2. Cashier occupied-table reads: compare the existence predicate with included-order filters before removing any work.
3. Supplier purchase-order item reads: inspect duplicated loads while preserving PDF and invoice history.
4. Supplier due-bill summary: preserve partial payments, installments and Decimal arithmetic.
5. Recent dashboard activity and stock-alert reads: confirm whether existing indexes and small limits are already appropriate.

Resume from the latest remote head of this PR, with an isolated worktree and physical dependencies. Recheck local changes and remote head before writing. Record an optimization or evidence-based disposition for each family. Preserve authorization, tenancy, accounting and concurrency guarantees; do not cache financial or operational state to reduce query counts. Any future cafeteria-aware port must scope shared reads and caches by the resolved cafeteria.

Keep the PR open and draft for manual review. Do not change main, deploy, force-push, alter hosted data/schema/policies/functions/cron, reset production statistics, weaken tests or overwrite others' commits. Stop continuation when the application backlog is dispositioned or further progress requires access or a user decision. Historical cumulative statistics do not disappear when application code changes.
