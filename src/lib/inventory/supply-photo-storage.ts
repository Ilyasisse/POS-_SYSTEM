import "server-only";

import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import sharp from "sharp";
import { isSupplyPhotoKey, isSupplyPhotoVersion } from "./supply-photo";

// Match the default Vercel request limit and bound reads without Content-Length.
export const maxSupplyPhotoBytes = 4_500_000;

export class SupplyPhotoInputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

type SupplyPhotoUpload = {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
};

function parseIfNoneMatch(value: string | null) {
  if (!value) return null;
  if (/^[ \t]*\*[ \t]*$/.test(value)) return "*";

  const tags = new Set<string>();
  // Keep commas inside quoted tags and ignore empty list members.
  const token = /[ \t]+|,|(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")/gy;
  let offset = 0;
  let needsComma = false;
  for (const match of value.matchAll(token)) {
    offset += match[0].length;
    if (match[0] === ",") needsComma = false;
    if (match[1] !== undefined) {
      if (needsComma) return null;
      tags.add(match[1]);
      needsComma = true;
    }
  }
  return offset === value.length && tags.size > 0 ? tags : null;
}

function matchesPhotoTag(condition: ReturnType<typeof parseIfNoneMatch>, etag: string | null) {
  return condition === "*" || (condition !== null && etag !== null && condition.has(etag));
}

function photoMetadata(response: Response, imageKey: string) {
  const contentType = isSupplyPhotoVersion(imageKey)
    ? "image/webp"
    : response.headers.get("content-type");
  if (!contentType || !/^image\/[a-z0-9.+-]+$/.test(contentType)) return null;

  const objectTag = response.headers.get("etag");
  const etag =
    objectTag && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(objectTag)
      ? '"' +
        createHash("sha256")
          .update(JSON.stringify([imageKey, objectTag, contentType]))
          .digest("hex") +
        '"'
      : null;
  return { contentType, etag };
}

export function supplyPhotoStorage() {
  const endpoint = process.env.R2_SUPPLY_IMAGE_ENDPOINT;
  const bucket = process.env.R2_SUPPLY_IMAGE_BUCKET;
  const accessKeyId = process.env.R2_SUPPLY_IMAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SUPPLY_IMAGE_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey)
    throw new Error("Supply photo storage is not configured.");

  const bucketUrl = new URL("/" + encodeURIComponent(bucket) + "/", endpoint);
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: "auto",
    retries: 2,
  });

  function objectUrl(supplyId: string, imageKey: string) {
    if (!isSupplyPhotoKey(imageKey)) throw new Error("Invalid supply photo object.");
    if (!isSupplyPhotoVersion(imageKey)) return new URL(encodeURIComponent(imageKey), bucketUrl);
    if (!/^[a-z0-9_-]{1,128}$/i.test(supplyId)) throw new Error("Invalid supply photo object.");
    return new URL(supplyId + "/" + imageKey + "/1200.webp", bucketUrl);
  }

  async function readObject(url: URL, method: "GET" | "HEAD") {
    const response = await client.fetch(url, { method, cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("R2 photo read failed (" + response.status + ").");
    return response;
  }

  return {
    async read(supplyId: string, imageKey: string, ifNoneMatch: string | null) {
      const url = objectUrl(supplyId, imageKey);
      const condition = parseIfNoneMatch(ifNoneMatch);
      if (condition !== null) {
        const head = await readObject(url, "HEAD");
        const metadata = head && photoMetadata(head, imageKey);
        if (!metadata) return null;
        if (matchesPhotoTag(condition, metadata.etag)) return { ...metadata, body: null };
      }

      const response = await readObject(url, "GET");
      if (!response?.body) return null;
      // The object can change after HEAD. Use the GET metadata for the streamed bytes.
      const metadata = photoMetadata(response, imageKey);
      if (!metadata) {
        await response.body.cancel();
        return null;
      }
      if (matchesPhotoTag(condition, metadata.etag)) {
        await response.body.cancel();
        return { ...metadata, body: null };
      }
      return { ...metadata, body: response.body };
    },
    async upload(supplyId: string, imageKey: string, { bytes, contentType }: SupplyPhotoUpload) {
      const response = await client.fetch(objectUrl(supplyId, imageKey), {
        method: "PUT",
        // R2 requires an explicit length when Next forwards the upload as a stream.
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(bytes.byteLength),
          "If-None-Match": "*",
        },
        body: bytes,
      });
      if (!response.ok) throw new Error("R2 photo upload failed (" + response.status + ").");
    },
    async remove(supplyId: string, imageKey: string) {
      const response = await client.fetch(objectUrl(supplyId, imageKey), { method: "DELETE" });
      if (!response.ok && response.status !== 404)
        throw new Error("R2 photo removal failed (" + response.status + ").");
    },
  };
}

export async function readSupplyPhoto(request: Request): Promise<SupplyPhotoUpload> {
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
        throw new SupplyPhotoInputError("This photo is larger than the upload limit.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = Buffer.concat(chunks, size);
  try {
    const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: "error" });
    const { mediaType } = await image.metadata();
    if (!mediaType?.startsWith("image/")) throw new Error("Unknown image type.");
    // Metadata reads only the header. Decode the image before accepting the original bytes.
    await image.stats();
    return { bytes: new Uint8Array(bytes), contentType: mediaType };
  } catch {
    throw new SupplyPhotoInputError("Choose a readable image file.");
  }
}
