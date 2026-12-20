# Inventory supply photos

The staff catalog, withdrawal screen, and recent withdrawals render responsive variants of the photo saved in the supply's admin details. Use the photo form to add, replace, or remove it independently of stock settings. Existing supplies show a placeholder until a photo is added.

## Configure storage

1. Apply the Prisma migration `20261220090000_add_inventory_supply_photo` during the normal database rollout before releasing the app.
2. In the app's existing Supabase project, create a **private** bucket named `inventory-supply-photos`. Set allowed MIME types to `image/webp` and the per-file limit to 4 MB. Keep anonymous and authenticated Storage policies from granting access to this bucket. The app uses its existing permission and cafeteria checks before accessing the bucket server-side.
3. Configure the existing `NEXT_PUBLIC_SUPABASE_URL` and the server-only `SUPABASE_SERVICE_ROLE_KEY` for that project. Use a separate project or isolated non-production database and bucket for tests.

Admins and managers can submit one JPEG, PNG or WebP file up to 4 MB. The server validates and re-encodes it, removes metadata, and stores WebP variants under the supply ID and generated photo version. The browser selects a variant through the app's authenticated media route.

If a database connection fails at commit time, the uploaded version is retained because the server may have saved the reference. If cleanup fails or a confirmed orphan accumulates, check the supply's current `imageKey` before removing a version directory. Keep the directory that matches that key. Product photo storage is independent.

## Mobile navigation

The staff page uses full-page client views under the existing `/inventory` route. History entries retain the catalog context. The `date` query parameter continues to control the movement and history date in Africa/Nairobi. The catalog always shows current stock.

The browser captures use local fixture data and show the catalog, withdrawal, history, and refreshed catalog in [light mode](screenshots/inventory-mobile/light.webp) and [dark mode](screenshots/inventory-mobile/dark.webp).
