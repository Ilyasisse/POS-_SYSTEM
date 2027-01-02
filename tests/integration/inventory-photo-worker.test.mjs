import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import worker from "../../cloudflare/inventory-photos/worker.mjs";

const secret = "test-secret-for-inventory-cdn-00001";
const objectKey = "Qaxwá (5 kg)--f9dc49e0-4fd9-4dc9-8c9f-1e92bdbdba90.jpg";
const origin = "https://media.example.test";
function signed(key = objectKey, expires = Math.floor(Date.now() / 1000) + 300) {
  const url = new URL("/inventory-photo", origin);
  url.searchParams.set("key", key);
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("sig", createHmac("sha256", secret)
    .update(JSON.stringify(["inventory-photo-v1", key, expires])).digest("hex"));
  return url;
}

test("edge cache is private, signed, and shared only after verification", async () => {
  const entries = new Map();
  const jobs = [];
  let reads = 0;
  const oldCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(request) { return entries.get(request.url)?.clone(); },
      async put(request, response) { entries.set(request.url, response); },
    },
  };
  const env = {
    INVENTORY_PHOTO_SECRET: secret,
    INVENTORY_PHOTOS: { async get(key) {
      reads++;
      if (key !== objectKey) return null;
      return { body: new Uint8Array([1, 2, 3]), httpMetadata: { contentType: "image/jpeg" }, httpEtag: '"abc"' };
    } },
  };
  const ctx = { waitUntil(job) { jobs.push(job); } };
  const fetchPhoto = (url, options) => worker.fetch(new Request(url, options), env, ctx);
  try {
    assert.equal((await fetchPhoto(origin + "/inventory-photo")).status, 403);
    assert.equal((await fetchPhoto(signed(objectKey, Math.floor(Date.now() / 1000) - 1))).status, 403);
    assert.equal((await fetchPhoto(signed("../secret"))).status, 403);
    const invalid = signed();
    invalid.searchParams.set("key", objectKey.replace("Qaxwá", "Other"));
    assert.equal((await fetchPhoto(invalid)).status, 403);
    assert.equal(reads, 0);
    const first = await fetchPhoto(signed());
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "private, no-store");
    assert.equal(first.headers.get("x-inventory-cache"), "MISS");
    assert.deepEqual(new Uint8Array(await first.arrayBuffer()), new Uint8Array([1, 2, 3]));
    await Promise.all(jobs);
    assert.equal(entries.size, 1);
    const second = await fetchPhoto(signed(objectKey, Math.floor(Date.now() / 1000) + 299));
    assert.equal(second.headers.get("x-inventory-cache"), "HIT");
    assert.deepEqual(new Uint8Array(await second.arrayBuffer()), new Uint8Array([1, 2, 3]));
    assert.equal(reads, 1);
    const forged = signed();
    forged.searchParams.set("sig", "0".repeat(64));
    assert.equal((await fetchPhoto(forged)).status, 403);
    assert.equal((await fetchPhoto([...entries.keys()][0])).status, 404);
    assert.equal((await fetchPhoto(signed(), { method: "POST" })).status, 404);
    assert.equal((await fetchPhoto(signed("Other--f9dc49e0-4fd9-4dc9-8c9f-1e92bdbdba90.jpg"))).status, 404);
    assert.equal(entries.size, 1);
  } finally {
    if (oldCaches === undefined) delete globalThis.caches;
    else globalThis.caches = oldCaches;
  }
});
