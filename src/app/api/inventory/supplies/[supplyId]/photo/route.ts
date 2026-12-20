import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canAccessStation, hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import {
  configureInventoryCafeteria,
  InventoryAccessError,
} from "@/lib/inventory/cafeteria-context";
import {
  isSupplyPhotoVersion,
  supplyPhotoWidths,
  maxSupplyPhotoBytes,
} from "@/lib/inventory/supply-photo";
import {
  readSupplyPhoto,
  supplyPhotoBucket,
  supplyPhotoObject,
  SupplyPhotoInputError,
} from "@/lib/inventory/supply-photo-storage";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ supplyId: string }> };
const photoHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: photoHeaders });
}

async function findSupply(actorId: string, supplyId: string) {
  return prisma.$transaction(async (tx) => {
    await configureInventoryCafeteria(tx, actorId, supplyId);
    return tx.inventorySupply.findUniqueOrThrow({
      where: { id: supplyId },
      select: { imageKey: true, isActive: true },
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
  const version = request.nextUrl.searchParams.get("v");
  const width = supplyPhotoWidths.find(
    (size) => String(size) === request.nextUrl.searchParams.get("w"),
  );
  if (!isSupplyPhotoVersion(version) || !width)
    return new Response(null, { status: 404, headers: photoHeaders });

  try {
    const supply = await findSupply(user.id, supplyId);
    if (supply.imageKey === version) {
      const { data, error } = await supplyPhotoBucket().download(
        supplyPhotoObject(supplyId, version, width),
      );
      if (!error && data)
        return new Response(data, { headers: { ...photoHeaders, "Content-Type": "image/webp" } });
    }
  } catch (error) {
    if (!(error instanceof InventoryAccessError))
      console.error("Could not read a supply photo:", error);
  }

  return new Response(null, { status: 404, headers: photoHeaders });
}

async function removeVariants(
  bucket: ReturnType<typeof supplyPhotoBucket>,
  supplyId: string,
  version: string,
) {
  if (!isSupplyPhotoVersion(version)) return;
  try {
    const { error } = await bucket.remove(
      supplyPhotoWidths.map((width) => supplyPhotoObject(supplyId, version, width)),
    );
    if (error) throw error;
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
  const versionHeader = request.headers.get("if-match");
  const previous = versionHeader?.slice(1, -1) ?? null;
  if (
    versionHeader !== '"none"' &&
    (!isSupplyPhotoVersion(previous) || versionHeader !== '"' + previous + '"')
  )
    return errorResponse("Refresh the supply before updating its photo.", 400);

  const expectedKey = versionHeader === '"none"' ? null : previous;
  const replacing = request.method === "PUT";
  if (replacing && Number(request.headers.get("content-length")) > maxSupplyPhotoBytes)
    return errorResponse("Choose a photo no larger than 4 MB.", 413);
  const nextKey = replacing ? randomUUID() : null;
  const conflict = () =>
    errorResponse("This photo changed. Refresh the supply and try again.", 409);

  try {
    const supply = await findSupply(user.id, supplyId);
    if (!supply.isActive) return errorResponse("This supply is no longer available.", 404);
    if (supply.imageKey !== expectedKey) return conflict();
    if (!nextKey && !expectedKey)
      return NextResponse.json({ imageKey: null }, { headers: photoHeaders });

    const bucket = supplyPhotoBucket();
    if (nextKey) {
      const sizes = await readSupplyPhoto(request);
      const uploaded = await Promise.allSettled(
        sizes.map(async ({ width, bytes }) => {
          const { error } = await bucket.upload(
            supplyPhotoObject(supplyId, nextKey, width),
            bytes,
            {
              contentType: "image/webp",
              upsert: false,
            },
          );
          if (error) throw error;
        }),
      );
      if (uploaded.some((result) => result.status === "rejected")) {
        await removeVariants(bucket, supplyId, nextKey);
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
        await removeVariants(bucket, supplyId, nextKey);
      // Keep the uploaded object if the transaction outcome is unknown.
      throw error;
    }

    if (count !== 1) {
      if (nextKey) await removeVariants(bucket, supplyId, nextKey);
      return conflict();
    }
    revalidatePath("/inventory");
    revalidatePath("/admin/inventory");
    revalidatePath("/admin/inventory/" + supplyId);
    if (expectedKey) await removeVariants(bucket, supplyId, expectedKey);
    return NextResponse.json({ imageKey: nextKey }, { headers: photoHeaders });
  } catch (error) {
    if (error instanceof InventoryAccessError)
      return errorResponse("This supply is not available.", 404);
    if (error instanceof SupplyPhotoInputError) return errorResponse(error.message, 400);
    console.error("Could not update a supply photo:", error);
    return errorResponse(
      "Could not confirm the photo update. Refresh to check the current photo.",
      503,
    );
  }
}

export { updatePhoto as PUT, updatePhoto as DELETE };
