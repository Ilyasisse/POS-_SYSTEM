// Private R2 media gateway. All requests, including edge cache hits, require a valid signature.
const version = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const rootKey = new RegExp("^[\\p{L}\\p{M}\\p{N}_.() -]{1,100}--" + version + "(?:\\.[a-zA-Z0-9]{1,16})?$", "u");
const legacyKey = new RegExp("^[a-zA-Z0-9_-]{1,128}/" + version + "/1200\\.webp$");
const security = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
};
const fail = (status) => new Response(null, { status, headers: security });

async function verify(secret, objectKey, expires, signature) {
  if (typeof secret !== "string" || secret.length < 32 || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  const bytes = Uint8Array.from(signature.match(/../g), (pair) => parseInt(pair, 16));
  return crypto.subtle.verify(
    "HMAC", key, bytes, new TextEncoder().encode(JSON.stringify(["inventory-photo-v1", objectKey, expires])),
  );
}

function privateResponse(response, cacheStatus) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(security)) headers.set(name, value);
  headers.set("X-Inventory-Cache", cacheStatus);
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/inventory-photo") return fail(404);

    const objectKey = url.searchParams.get("key") ?? "";
    const rawExpires = url.searchParams.get("expires") ?? "";
    const signature = url.searchParams.get("sig") ?? "";
    const expires = Number(rawExpires);
    const now = Math.floor(Date.now() / 1000);
    if (
      !rootKey.test(objectKey) && !legacyKey.test(objectKey) ||
      !/^\d{1,12}$/.test(rawExpires) || !Number.isSafeInteger(expires) ||
      expires <= now || expires > now + 330 ||
      !(await verify(env.INVENTORY_PHOTO_SECRET, objectKey, expires, signature))
    ) return fail(403);

    // The synthetic cache URL is never a public route. Signatures aren't part of the
    // cache key, but verification ALWAYS happens before cache lookup.
    const cacheUrl = new URL("/__inventory-photo-cache/v1/" + encodeURIComponent(objectKey), url.origin);
    const cacheKey = new Request(cacheUrl.toString());
    const cache = caches.default;
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return privateResponse(hit, "HIT");
    } catch {
      // CDN cache failure must not block authenticated media.
    }

    let object;
    try {
      object = await env.INVENTORY_PHOTOS.get(objectKey);
    } catch {
      return fail(503);
    }
    if (!object) return fail(404);
    const type = legacyKey.test(objectKey) ? "image/webp" : object.httpMetadata?.contentType;
    if (!type || !/^image\/[a-z0-9.+-]+$/.test(type)) return fail(404);

    // UUID-based objects are never overwritten. Keep cache TTL short to bound
    // the time a recently deleted image can be served with an unexpired capability.
    const response = new Response(object.body, {
      headers: {
        ...security,
        "Content-Type": type,
        "Cache-Control": "public, max-age=60",
        ...(object.httpEtag ? { ETag: object.httpEtag } : {}),
      },
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    return privateResponse(response, "MISS");
  },
};
