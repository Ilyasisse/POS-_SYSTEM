# Inventory supply photos

The staff catalog, withdrawal screen, and recent withdrawals display the photo saved in the supply’s admin details. Use the photo form to add, replace, or remove it independently of stock settings. Supplies show a placeholder until a photo is added.

## Configure storage

1. Confirm the target database has Prisma migration `20261220090000_add_inventory_supply_photo` before deploying the app.
2. Use the private `mashallah-cafe-inventory-photos` Cloudflare R2 bucket for production and `mashallah-cafe-inventory-photos-preview` for preview. Use a bucket-scoped Object Read & Write API token and a separate database for each environment.
3. Set the R2 S3 endpoint, bucket name, access key ID, and secret access key using the server-only `R2_SUPPLY_IMAGE_*` settings in `.env.example`.

Admins and managers can upload one readable image per supply. The server identifies the format from the file contents and saves the original bytes at the bucket root. The object name retains the uploaded filename with a unique identifier before the extension, such as `Fiin 5kg--<uuid>.jpg`. The authenticated media route serves the detected image type. Uploads pass through the app’s request body limit.

For an environment switching from Supabase Storage, copy and verify the `1200.webp` file for each active version at the same legacy R2 path before switching.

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
