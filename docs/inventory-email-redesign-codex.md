# Codex brief: Inventory email redesign

## Goal

Redesign the immediate low/out-of-stock inventory notification and the daily internal-supply digest to look like the current Mash Allah Cafe POS. This is a presentation-only change: retain all inventory rules, notification triggers, scheduling, recipients and delivery behavior. The user approved coffee brown, warm cream and golden amber from the existing theme, not an alternative green brand.

Work on this PR's existing branch `feat/inventory-email-theme` (base `main`), commit and push implementation to it, and keep this pull request in draft. Do not push to main, merge, mark ready, deploy manually or send actual production emails. If starting from this document outside the existing PR, locate the draft PR/branch first; only create a new branch and draft PR if neither exists.

## Existing code and scope

| File | Relevant code |
| --- | --- |
| `src/app/globals.css` | Authoritative light/dark colors and radius |
| `src/lib/inventory/inventory.ts` | `formatInventoryAlertHtml`, `formatDailyInventoryDigestHtml`, `sendInventoryAlerts`, `sendDailyInventorySupplyDigest`, `getInventoryAlertStatus`, `escapeHtml` |
| `src/app/api/cron/inventory-low-stock/route.ts` | Existing authenticated daily cron; do not change |
| `src/app/inventory/actions.ts`, `src/app/admin/(operations)/inventory/actions.ts` | Existing inventory alert callers; do not alter behavior |
| `tests/unit/` | Add focused renderer tests using repository's TypeScript Node test setup |

Read repository AGENTS.md and relevant conventions before implementation. Recheck current code; this brief was made from main on 2026-12-26. Current immediate alert type supports Product and Supply; preserve both. Daily digest is internal supplies only. Current email subjects are `Inventory Alert: LOW STOCK`, `Inventory Alert: OUT OF STOCK`, and `Daily Inventory Alert`; keep them unchanged. Existing Resend configuration is RESEND_API_KEY, INVENTORY_ALERT_EMAIL_FROM and INVENTORY_ALERT_EMAIL_TO. Do not expose secrets or change deployment configuration.

Prefer a small pure email-rendering module, e.g. `src/lib/inventory/inventory-email.ts`, with shared layout helpers/theme tokens and typed input, imported by inventory.ts. Keep database queries, status updates, send functions, quantities and business logic in existing modules. Adapt to repo's actual structure; avoid unrelated refactors and new dependencies.

## Theme design tokens

Translate current OKLCH colors into sRGB HEX for broad email support. Use inline styles and fallback colors rather than CSS variables/Tailwind classes. Use Inter if available, then Segoe UI, Arial, sans-serif.

| Token | Light (default) | Dark (optional enhancement) |
| --- | --- | --- |
| background | #FEF8EF | #090A0D |
| foreground | #301A0C | #F2F3F5 |
| card | #FFFEFA | #15171B |
| primary / CTA | #49260F | #F9B73F |
| primary foreground | #FFF9ED | #101214 |
| header (dark mode uses sidebar) | #49260F | #0D1013 |
| header text | #FFF9ED | #F2F3F5 |
| gold accent | #FEBE4E | #F9B73F |
| secondary | #F9E5C7 | #272A2F |
| muted card / surface | #F9EDDD | #232529 |
| muted foreground | #78614F | #AAAEB6 |
| border | #E5D3BD | #393D44 |
| warning | #EBAA2D | #F0B13F |
| warning text | #3E2005 | #2E1603 |
| destructive | #E7000B | #FF6467 |
| success | #2C9B53 | #49B86C |
| radius | 12px | 12px |

Pale red alert surface may be #FEE2E2 / #391D23; use a sufficiently contrasting dark red on pale red for small text (e.g. #B91C1C), not low-contrast decorative text. Light theme is the production default. Optional dark styling via supported email-client media queries only if it degrades safely; no app-side theme toggle in real email. Do not require an external stylesheet, JavaScript, web font or image.

## Shared email layout

- Outer cream canvas with centered card, max width about 600px; fluid full width on phone, generous desktop margins, 16px content padding on narrow screens and 24px at desktop.
- Brown header with Mash Allah Cafe in cream and Inventory Management in amber; thin 4px amber separator. Use an existing approved logo only if suitable and safely hosted; otherwise text branding, optionally a simple coffee symbol with readable fallback. Do not invent an official logo.
- Card surface, thin theme border, 12px corners, clear typography, consistent footer.
- Small date/timestamp (format actual render/send time in Africa/Nairobi UTC+3; no fake timestamp). Use existing shared timezone helpers if practical; inject a Date into pure renderers for deterministic tests.
- Strong CTA, brown background with cream text. Use an absolute HTTPS URL derived from existing trusted app/base URL config and verified inventory route. Preview used /inventory; admin route /admin/inventory also exists. Verify intended recipients' permissions and choose the appropriate existing route; do not hardcode a preview deployment or expose a token. If configuration is unavailable, omit the link rather than invent one; if needed, document the configuration approach.
- Footer: Mash Allah Cafe · Automated inventory alert/report.
- Min 14px body, 12px secondary labels, readable line heights, 20–26px main heading, 44px CTA target. Do not depend on color alone to communicate status.
- Email-safe presentation tables where useful (role=presentation), inline CSS, width attributes and readable fallbacks. No CSS grid/flex as a requirement. Keep stacked mobile supply rows as the default. Gmail, Outlook and Apple Mail should remain readable without border-radius, media queries or progress-bar styles.


## Approved visual direction: mockup images

Use the following mobile PNG mockups as the layout reference. These are static design illustrations with synthetic data, not screenshots of implemented templates or real email-client rendering. Match the light mockups by default; dark mode is progressive enhancement. The coffee mark is illustrative, not the official logo.

| Immediate low stock | Daily inventory digest |
| --- | --- |
| ![Light stock alert](inventory-email-mockups/low-stock-light.png) | ![Light daily digest](inventory-email-mockups/daily-light.png) |
| ![Dark stock alert](inventory-email-mockups/low-stock-dark.png) | ![Dark daily digest](inventory-email-mockups/daily-dark.png) |

## 1. Immediate stock alert

### Visual reference (synthetic example)

```text
┌──────────────────────────────────────┐
│ Mash Allah Cafe                      │  coffee brown
│ Inventory Management                 │  amber
├──────────────────────────────────────┤  amber rule
│ [ LOW STOCK ]           Date · Time  │
│                                      │
│ Example Supply                       │
│ This supply has reached its low      │
│ stock threshold.                     │
│                                      │
│ ┌────────────────┐ ┌───────────────┐ │
│ │ Current stock  │ │ Low threshold │ │
│ │ 4              │ │ 4             │ │
│ └────────────────┘ └───────────────┘ │
│ Stock relative to threshold     100% │
│ ████████████████████████████████████  │
│                                      │
│ Restocking recommended               │
│ Review this supply before it runs out.│
│                                      │
│          View inventory              │
├──────────────────────────────────────┤
│ Mash Allah Cafe · Automated alert    │
└──────────────────────────────────────┘
```

Render item name and preserve item type (Product or Supply). Current immediate InventoryAlert type has no unit, so do not invent one; if available naturally and safely without changing behavior, unit may be optional. Render quantities accurately, including decimals.

- LOW: amber badge and meter; copy distinguishes below threshold vs exactly at threshold. Exactly at threshold is still LOW.
- OUT: red badge, current quantity zero under existing rules, urgent text "Immediate attention required", red status treatment. Preserve existing quantity display if a negative quantity is possible; do not alter underlying data.
- Meter represents actual current stock divided by a positive threshold, not percent of capacity, and is labeled "Stock relative to threshold". Clamp only the visual bar to 0–100%; handle threshold <=0, negative/nonfinite values gracefully without division by zero, NaN or Infinity. Use a textual fallback or omit ratio if undefined.
- No invented reorder quantities or supplier orders. CTA: View inventory.

## 2. Daily internal inventory digest

### Visual reference (synthetic example)

```text
┌──────────────────────────────────────┐
│ Mash Allah Cafe                      │
│ Inventory Management                 │
├──────────────────────────────────────┤
│ Date · Time                          │
│ Daily inventory report               │
│ 3 supplies require your attention.   │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐  │
│ │ 3       │ │ 1       │ │ 2       │  │
│ │ Alerts  │ │ Out     │ │ Low     │  │
│ └─────────┘ └─────────┘ └─────────┘  │
│                                      │
│ OUT OF STOCK                         │
│ Example Supply A        OUT OF STOCK │
│ 0 Box               Threshold: 4 Box │
│ Immediate attention required         │
│                                      │
│ LOW STOCK                            │
│ Example Supply B            LOW STOCK│
│ 1 Bag               Threshold: 5 Bag │
│ ███████░░░░░░░░░░░░░░░░░░░░░░░░░░  │
│                                      │
│ Example Supply C        AT THRESHOLD │
│ 3 Roll             Threshold: 3 Roll │
│ ████████████████████████████████████  │
│                                      │
│          Manage inventory            │
├──────────────────────────────────────┤
│ Mash Allah Cafe · Automated report   │
└──────────────────────────────────────┘
```

- Header and footer match the immediate alert. Three summary cards: total alerts = LOW + OUT, OUT count, LOW count. Counts derived from filtered data, not fixed examples.
- Split into OUT first, then LOW. Within LOW, sort ascending by current-stock/threshold ratio (deterministic ties by item name/id; do not mutate input). Use existing statuses and do not reclassify items. Omit empty sections.
- Each item is a mobile-friendly row/card with escaped supply name, human-readable status, current stock and threshold including stored unit and appropriate meter/status copy. Exactly at threshold is labeled AT THRESHOLD and counts as LOW. Below threshold: LOW STOCK. Out: OUT OF STOCK.
- Avoid wide four-column tables that overflow phones. Do not count healthy items as alerts.
- Empty state: all supplies OK, total/LOW/OUT all zero, use theme's success token and clear reassuring copy; preserve existing daily email sending behavior. No false warning. CTA: Manage inventory.
- Synthetic examples above are design fixtures only. No live inventory data, email addresses, or customer data in commits, screenshots or test fixtures.

## Safety and compatibility

- Escape all dynamic HTML text (item name, type, unit, date/status as appropriate), including immediate alert which currently interpolates names directly. Escape attributes and validate link protocol/origin; no raw untrusted HTML or script.
- Preserve sender/recipient env vars, subject lines, Resend error handling/result types, alert transition semantics (including existing supply-zero logic), cron auth, schedule, tenant/cafeteria behavior, quantity precision and status updates. No schema migration or new production data access.
- Add meaningful plain-text equivalents to Resend payloads for both designs, preserving status/date/quantities/units/CTA where applicable, including healthy state.
- Render images/HTML locally using synthetic mock data only. Do not send live email, run cron against production, read live inventory, or change environment variables.
- Keep PR limited to templates, supporting pure helpers, tests and documentation.

## Tests and validation

Use existing test runner (package.json uses `tsx --test`). Add tests such as `tests/unit/inventory-email.test.ts`:

1. Immediate LOW and OUT for supply; Product support.
2. Equality with threshold remains LOW and shows AT THRESHOLD or equivalent single-alert copy.
3. Digest mixed statuses, correct summary counts, OUT before LOW, LOW ordering, accurate units/decimals and healthy items excluded.
4. Empty healthy digest and no empty alert sections.
5. Threshold zero, fractional and edge quantities: no invalid CSS width, NaN or Infinity.
6. Malicious/special-character item names and units escaped, attribute-safe configuration URL, missing/invalid URL behavior.
7. Correct UTC+3 timestamp with injected Date; timezone conversion/wrapping day test.
8. Plain-text output matches important HTML facts; no JS, unsupported app-specific classes or external CSS required.
9. Existing send tests (if present) continue to pass; use mocks, never actual Resend credentials.
10. Preview at 320/375px mobile and 600px desktop for both alert states and mixed/healthy digest; inspect long names/units, no horizontal scroll or clipped content. Capture before/after screenshots using synthetic data if possible; distinguish browser visual preview from actual email-client testing.

Run focused tests (e.g. `npx tsx --test tests/unit/inventory-email.test.ts`), relevant existing inventory tests, targeted ESLint and Prettier checks, TypeScript check and broader tests/build where environment permits. Report actual commands/results and blockers; do not claim untested email-client compatibility.

## Completion checklist for Codex

- [ ] Implement both templates and shared email-safe design.
- [ ] Match existing light theme; dark enhancement is optional and safe.
- [ ] Preserve inventory business rules and Resend behavior.
- [ ] Add secure escaping, plain text, mobile-friendly layout and edge-case tests.
- [ ] Generate synthetic before/after previews and include in PR description or repo-safe docs if helpful.
- [ ] Run validation and summarize results.
- [ ] Commit implementation to `feat/inventory-email-theme` and push to GitHub.
- [ ] Update this existing draft PR with implementation summary, affected files, test evidence, screenshots (if available), and remaining limitations.
- [ ] Leave PR draft and do not merge or push to main.
