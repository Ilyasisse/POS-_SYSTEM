# Cashier V1 quality verification

Local branch: `cashier-v1-quality-100`.

The branch contains PR #203 at `753dce49` followed by the cafeteria-context fix
`09f2fd90`. The cleanup is maintained on this branch for integration into parent
`cashier-v1` and draft PR #203. Original parent-worktree edits are preserved
separately before integration.

## What changed

- Split large React components, share repeated table/login/supplier-bill UI, and
  make customer/staff data requests cancellable through React Query.
- Remove private declarations and modules with no consumers. Preserve the existing
  exported UI primitives and active server actions.
- Bind receipt row-lock queries through Prisma tagged templates and serialize audit
  dates/decimals explicitly. Keep V1 receipt guards and transaction ownership.
- Apply independent checkout/receipt pagination, stable receipt ordering, and a
  continuation sentinel; exclude receipts already assigned to V1 orders.
- Validate OAuth destinations and use the request origin for callbacks. Keep the
  existing constant-time MacroDroid shared-secret verification explicit.
- Keep supplier scheduler stages sequential because each consumes preceding writes.
- Convert the menu performance harness to ESM (`menu-lcp.mjs`).
- Add strict local lint/Doctor commands and GitHub Actions quality checks.

## Verified locally

| Check                                           | Result                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `npm run lint`                                  | Zero errors and warnings                                                |
| `npm run doctor:check`                          | Doctor 0.9.23, full uncached scan, 645 files, 100/100, zero diagnostics |
| `npm test` with `TZ=UTC`                        | 413 general tests and 37 React tests passed                             |
| Affected date suites with `TZ=Africa/Nairobi`   | 30 tests passed                                                         |
| `npm run test:cashier-v1:postgres`              | 19 tests passed, including cafeteria defaults and rollback              |
| `npm run test:cashier-v1:browser`               | Five desktop/mobile journeys passed                                     |
| Prisma validation, TypeScript, production build | Passed                                                                  |
| Changed-file formatting and Git whitespace      | Passed                                                                  |

The baseline had six ESLint errors, 55 warnings, Doctor 54/100 (69 warnings),
and an inventory timestamp failure. Date fixtures now use explicit timezone
interpretation. Negative gate tests reject incomplete/below-100 Doctor reports
and warning-only ESLint runs. Failing general/render tests were also observed to
fail `npm test` during verification.

## Local test environment

This worktree has its own physical `node_modules` and ignored `.env` using local
fixtures. The disposable PostgreSQL container is
`cashier-v1-quality-100-postgres`, bound to `127.0.0.1:55441`, with database
`cashier_v1_quality`. It is stopped after verification. Browser Auth/analytics
fixtures bind to `127.0.0.1:43107`; the test app uses port `3107`.

To rerun database/browser checks in PowerShell from this worktree:

```powershell
docker start cashier-v1-quality-100-postgres
$env:CASHIER_V1_TEST_DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:55441/cashier_v1_quality'
npm run test:cashier-v1:postgres
npm run test:cashier-v1:browser
docker stop cashier-v1-quality-100-postgres
```

No hosted schema/data changes or deployment were performed during local verification.
The strict workflow is included for GitHub verification; branch-protection settings
remain unchanged.
The existing repository-wide formatting backlog is outside this cleanup; only
changed/added files were formatted. Physical printer output and actual payment
provider delivery were not tested.
