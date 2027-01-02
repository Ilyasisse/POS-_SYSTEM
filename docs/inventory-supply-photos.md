# Inventory supply photos

The staff catalog, withdrawal screen, and recent withdrawals display the photo saved in the supply’s admin details. Use the photo form to add, replace, or remove it independently of stock settings. Supplies show a placeholder until a photo is added.

## Configure storage

1. Confirm the target database has Prisma migration `20261220090000_add_inventory_supply_photo` before deploying the app.
2. Use the private `mashallah-cafe-inventory-photos` Cloudflare R2 bucket for production and `mashallah-cafe-inventory-photos-preview` for preview. Use a bucket-scoped Object Read & Write API token and a separate database for each environment.
3. Set the R2 S3 endpoint, bucket name, access key ID, and secret access key using the server-only `R2_SUPPLY_IMAGE_*` settings in `.env.example`.

Admins and managers can upload one readable image per supply. The server identifies the format from the file contents and saves the original bytes at the bucket root. The object name retains the uploaded filename with a unique identifier before the extension, such as `Fiin 5kg--<uuid>.jpg`. The authenticated media route serves the detected image type. Uploads pass through the app’s request body limit.

For an environment switching from Supabase Storage, copy and verify the `1200.webp` file for each active version at the same legacy R2 path before switching.

## Cloudflare CDN delivery (private bucket)

The Vercel GET endpoint still verifies the session, staff permissions, and cafeteria ownership. With the CDN settings enabled it returns a 307 with a five-minute signed URL instead of reading or streaming image bytes. The browser follows it directly to the Cloudflare Worker. The Worker validates the HMAC before looking in its edge cache, then reads the existing private R2 bucket on a miss. It caches immutable object paths for 60 seconds and returns private/no-store responses to browsers. Uploads, deletion, and DB references remain unchanged. An already issued URL is a bearer capability and can work until expiry; the Worker cannot instantly revoke it when a staff session ends. Recently deleted cached images may continue to work for up to the short cache TTL.

### Deployment

1. Verify `inventory-media.mashallahcafe.com` is an unused Cloudflare-managed hostname. Edit `cloudflare/inventory-photos/wrangler.toml` if necessary. Do not expose the bucket with r2.dev or a public R2 custom domain.
2. From `cloudflare/inventory-photos`, deploy the Worker via the authenticated Cloudflare CLI (`npx wrangler deploy`). The config binds the existing production bucket and creates a Worker custom domain. The Workers Cache API requires the custom domain to actually cache responses.
3. Generate a new random secret (at least 32 characters) in an approved secret manager. Set it as `INVENTORY_PHOTO_SECRET` using `npx wrangler secret put INVENTORY_PHOTO_SECRET`; never commit it. Use the same value in Vercel's server-only `R2_SUPPLY_IMAGE_CDN_SECRET` and set `R2_SUPPLY_IMAGE_CDN_ORIGIN=https://inventory-media.mashallahcafe.com`. Keep existing R2 variables for uploads and deletion. For preview, deploy a separate Worker with the preview bucket and a different hostname and secret; do not point preview at production.
4. Before enabling Vercel settings, verify unsigned requests return 403 and the Worker has the intended R2 binding. Redeploy only after the Worker and secret are configured. Verify authenticated GET redirects to the custom hostname, returns the correct image, and repeated signed URLs for the same image show `X-Inventory-Cache: HIT` from the same Cloudflare location. Confirm admin and staff access, unauthorized access, photo replacement/removal and old legacy paths. Watch Vercel transfer and Cloudflare Worker/R2 metrics.
5. Roll back by removing both CDN variables and redeploying; the original private Vercel delivery remains available. Never change the bucket to public as a workaround.

## Move existing R2 photos to the bucket root

The app can read legacy `<supplyId>/<version>/1200.webp` objects and new root objects. Deploy that support before changing any references. For Fiin and Sonkor, use `Fiin--<version>.webp` and `Sonkor--<version>.webp` because the original upload names were discarded.

1. Read both current `imageKey` values and confirm they still point to legacy R2 objects. Record the supply IDs, cafeteria ID, legacy keys, and destination keys for rollback.
2. Keep a private backup of each original. Copy each WebP to its root key with a create-only write and verify the bytes and `image/webp` content type.
3. Update only the two matching supply references in one transaction. Match each supply ID, cafeteria ID, and the recorded legacy `imageKey`. Roll back if either reference has changed.
4. Verify the photos in admin and staff inventory. Recheck the database references before removing the two original objects. Keep the backups so the legacy objects and matching references can be restored before rolling back the app.

If a database commit outcome is unknown, check the current `imageKey` before removing any potentially referenced photo.

## Mobile navigation

The staff page uses full-page client views under the existing `/inventory` route. History entries retain the catalog context. The `date` query parameter continues to control the movement and history date in Africa/Nairobi. The catalog always shows current stock.

The browser captures use local fixture data and show the catalog, withdrawal, history, and refreshed catalog in [light mode](screenshots/inventory-mobile/light.webp) and [dark mode](screenshots/inventory-mobile/dark.webp).
