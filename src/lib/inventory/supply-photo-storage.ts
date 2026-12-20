import "server-only";

import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import {
  isSupplyPhotoVersion,
  maxSupplyPhotoBytes,
  supplyPhotoWidths,
  type SupplyPhotoWidth,
} from "./supply-photo";

const bucketName = "inventory-supply-photos";

export class SupplyPhotoInputError extends Error {}

export function supplyPhotoBucket() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supply photo storage is not configured.");

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage.from(bucketName);
}

export function supplyPhotoObject(supplyId: string, version: string, width: SupplyPhotoWidth) {
  if (!/^[a-z0-9_-]{1,128}$/i.test(supplyId) || !isSupplyPhotoVersion(version))
    throw new Error("Invalid supply photo object.");
  return supplyId + "/" + version + "/" + width + ".webp";
}

export async function readSupplyPhoto(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new SupplyPhotoInputError("Choose a photo first.");

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxSupplyPhotoBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SupplyPhotoInputError("Choose a photo no larger than 4 MB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = Buffer.concat(chunks, size);
  const signature = bytes.subarray(0, 12);
  const expected = {
    "image/jpeg": signature.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "jpeg" : null,
    "image/png": signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "png"
      : null,
    "image/webp":
      signature.toString("ascii", 0, 4) === "RIFF" && signature.toString("ascii", 8, 12) === "WEBP"
        ? "webp"
        : null,
  };
  const format = expected[request.headers.get("content-type") as keyof typeof expected];
  if (typeof format !== "string")
    throw new SupplyPhotoInputError("Choose a JPEG, PNG, or WebP photo.");

  try {
    const image = sharp(bytes, { limitInputPixels: 24_000_000 }).rotate();
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1)
      throw new Error("The image format does not match the upload.");
    return await Promise.all(
      supplyPhotoWidths.map(async (width) => ({
        width,
        bytes: await image
          .clone()
          .resize({ width, height: (width * 3) / 4, fit: "cover" })
          .webp({ quality: 80 })
          .toBuffer(),
      })),
    );
  } catch {
    throw new SupplyPhotoInputError("Choose a readable, still photo under 24 megapixels.");
  }
}
