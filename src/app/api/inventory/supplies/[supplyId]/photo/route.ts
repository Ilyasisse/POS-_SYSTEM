import { randomUUID, createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canAccessStation, hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import {
  configureInventoryCafeteria,
  InventoryAccessError,
} from "@/lib/inventory/cafeteria-context";
import {
  createSupplyPhotoKey,
  decodeSupplyPhotoHeader,
  isSupplyPhotoKey,
  isSupplyPhotoVersion,
  supplyPhotoFilenameHeader,
  supplyPhotoIfMatch,
} from "@/lib/inventory/supply-photo";
import {
  maxSupplyPhotoBytes,
  readSupplyPhoto,
  supplyPhotoStorage,
  SupplyPhotoInputError,
} from "@/lib/inventory/supply-photo-storage";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ supplyId: string }> };
const photoHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: photoHeaders });
}

// Only issue a short-lived capability after the existing user and cafeteria checks.
function cloudflarePhotoUrl(supplyId: string, imageKey: string) {
  const base = process.env.R2_SUPPLY_IMAGE_CDN_ORIGIN;
  const secret = process.env.R2_SUPPLY_IMAGE_CDN_SECRET;
  if (!base && !secret) return null; // Explicit rollback / local development.
  if (!base || !secret || secret.length < 32) throw new Error("Incomplete inventory CDN configuration.");

  const url = new URL(base);
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    throw new Error("Invalid inventory CDN origin.");
  if (!/^[a-z0-9_-]{1,128}$/i.test(supplyId)) throw new Error("Invalid supply ID.");

  const key = isSupplyPhotoVersion(imageKey) ? supplyId + "/" + imageKey + "/1200.webp" : imageKey;
  const expires = Math.floor(Date.now() / 1000) + 300;
  const signature = createHmac("sha256", secret)
    .update(JSON.stringify(["inventory-photo-v1", key, expires]))
    .digest("hex");
  url.pathname = "/inventory-photo";
  url.searchParams.set("key", key);
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("sig", signature);
  return url.toString();
}

async function findSupply(actorId: string, supplyId: string) {
  return prisma.$transaction(async (tx) => {
    await configureInventoryCafeteria(tx, actorId, supplyId);
    return tx.inventorySupply.findUniqueOrThrow({
      where: { id: supplyId },
      select: { imageKey: true, isActive: true, name: true },
    });
  });
}

export async function GET(request: NextRequest, { params }: RouteContext) {
  const user = await getCurrentUser();
  const admin =
    user &&
    hasPermission(user, PERMISSIONS.ADMIN_ACCESS) &&
    hasPermission(user, PERMISSIONS.INVENTORY_MANAGE);
  const staff =
    user && hasPermission(user, PERMISSIONS.INVENTORY_VIEW) && canAccessStation(user, ["CABITAAN"]);
  if (!user?.isActive || (!admin && !staff))
    return new Response(null, { status: 403, headers: photoHeaders });

  const { supplyId } = await params;
  if (!isSupplyPhotoKey(request.nextUrl.searchParams.get("v")))
    return new Response(null, { status: 404, headers: photoHeaders });

  try {
    const supply = await findSupply(user.id, supplyId);
    // The URL version lets the UI refresh immediately. The database selects the current photo.
    if (isSupplyPhotoKey(supply.imageKey)) {
      const redirect = cloudflarePhotoUrl(supplyId, supply.imageKey);
      if (redirect) {
        return new Response(null, {
          status: 307,
          headers: { ...photoHeaders, Location: redirect, "Referrer-Policy": "no-referrer" },
        });
      }
      const photo = await supplyPhotoStorage().read(
        supplyId,
        supply.imageKey,
        request.headers.get("if-none-match"),
      );
      if (photo) {
        const headers = {
          ...photoHeaders,
          "Cache-Control": "private, no-cache",
          ...(photo.etag && { ETag: photo.etag }),
          ...(photo.contentType === "image/svg+xml" && {
            "Content-Security-Policy":
              "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
          }),
        };
        if (photo.body === null) return new Response(null, { status: 304, headers });
        return new Response(photo.body, {
          headers: { ...headers, "Content-Type": photo.contentType },
        });
      }
    }
  } catch (error) {
    if (!(error instanceof InventoryAccessError))
      console.error("Could not read a supply photo:", error);
  }

  return new Response(null, { status: 404, headers: photoHeaders });
}

async function removePhoto(
  storage: ReturnType<typeof supplyPhotoStorage>,
  supplyId: string,
  imageKey: string,
) {
  if (!isSupplyPhotoKey(imageKey)) return;
  try {
    await storage.remove(supplyId, imageKey);
  } catch (error) {
    console.error("Could not clean up a supply photo:", error);
  }
}

async function updatePhoto(request: NextRequest, { params }: RouteContext) {
  // These credentialed writes are accepted only from the same origin.
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return errorResponse("Forbidden.", 403);

  const user = await getCurrentUser();
  if (
    !user?.isActive ||
    !hasPermission(user, PERMISSIONS.ADMIN_ACCESS) ||
    !hasPermission(user, PERMISSIONS.INVENTORY_MANAGE)
  )
    return errorResponse("Forbidden.", 403);

  const { supplyId } = await params;
  const ifMatch = request.headers.get("if-match");
  const previous = decodeSupplyPhotoHeader(ifMatch?.slice(1, -1) ?? null);
  if (
    ifMatch !== supplyPhotoIfMatch(null) &&
    (!isSupplyPhotoKey(previous) || ifMatch !== supplyPhotoIfMatch(previous))
  )
    return errorResponse("Refresh the supply before updating its photo.", 400);

  const expectedKey = ifMatch === supplyPhotoIfMatch(null) ? null : previous;
  const replacing = request.method === "PUT";
  if (replacing && Number(request.headers.get("content-length")) > maxSupplyPhotoBytes)
    return errorResponse("This photo is larger than the upload limit.", 413);
  const conflict = () =>
    errorResponse("This photo changed. Refresh the supply and try again.", 409);

  try {
    const supply = await findSupply(user.id, supplyId);
    if (!supply.isActive) return errorResponse("This supply is no longer available.", 404);
    if (supply.imageKey !== expectedKey) return conflict();
    if (!replacing && !expectedKey)
      return NextResponse.json({ imageKey: null }, { headers: photoHeaders });

    const storage = supplyPhotoStorage();
    let nextKey: string | null = null;
    if (replacing) {
      const photo = await readSupplyPhoto(request);
      const filename = decodeSupplyPhotoHeader(request.headers.get(supplyPhotoFilenameHeader));
      nextKey = createSupplyPhotoKey(filename || supply.name, randomUUID());
      try {
        await storage.upload(supplyId, nextKey, photo);
      } catch (error) {
        // A rejected or unconfirmed PUT does not establish ownership of the object.
        console.error("Could not upload a supply photo:", error);
        return errorResponse("Could not upload this photo. Your previous photo was kept.", 503);
      }
    }

    let count: number;
    try {
      count = await prisma.$transaction(async (tx) => {
        await configureInventoryCafeteria(tx, user.id, supplyId);
        const result = await tx.inventorySupply.updateMany({
          where: { id: supplyId, isActive: true, imageKey: expectedKey },
          data: { imageKey: nextKey },
        });
        return result.count;
      });
    } catch (error) {
      if (error instanceof InventoryAccessError && nextKey)
        await removePhoto(storage, supplyId, nextKey);
      // Keep the uploaded object if the transaction outcome is unknown.
      throw error;
    }

    if (count !== 1) {
      if (nextKey) await removePhoto(storage, supplyId, nextKey);
      return conflict();
    }
    revalidatePath("/inventory");
    revalidatePath("/admin/inventory");
    revalidatePath("/admin/inventory/" + supplyId);
    if (expectedKey) await removePhoto(storage, supplyId, expectedKey);
    return NextResponse.json({ imageKey: nextKey }, { headers: photoHeaders });
  } catch (error) {
    if (error instanceof InventoryAccessError)
      return errorResponse("This supply is not available.", 404);
    if (error instanceof SupplyPhotoInputError) return errorResponse(error.message, error.status);
    console.error("Could not update a supply photo:", error);
    return errorResponse(
      "Could not confirm the photo update. Refresh to check the current photo.",
      503,
    );
  }
}

export { updatePhoto as PUT, updatePhoto as DELETE };
