import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { NextRequest, NextResponse } from "next/server.js";
import sharp from "sharp";
import ts from "typescript";

function compile(path) {
  return new vm.Script(
    ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    { filename: path },
  );
}

function load(script, dependencies = {}, extraEnv = {}) {
  const exports = {};
  script.runInNewContext({
    exports,
    require(name) {
      assert.ok(name in dependencies, `Missing test dependency ${name}`);
      return dependencies[name];
    },
    Buffer,
    URL,
    Response,
    process: {
      env: {
        R2_SUPPLY_IMAGE_ENDPOINT: "https://storage.example.test",
        R2_SUPPLY_IMAGE_BUCKET: "photos",
        R2_SUPPLY_IMAGE_ACCESS_KEY_ID: "test",
        R2_SUPPLY_IMAGE_SECRET_ACCESS_KEY: "test",
        ...extraEnv,
      },
    },
    console: { error() {} },
  });
  return exports;
}

const keys = load(compile("src/lib/inventory/supply-photo.ts"));
const storageModule = compile("src/lib/inventory/supply-photo-storage.ts");
const routeModule = compile("src/app/api/inventory/supplies/[supplyId]/photo/route.ts");
const origin = "https://pos.example.test";

function fixture(makeId = randomUUID, extraEnv = {}) {
  const objects = new Map();
  const reads = [];
  const session = { user: { id: "admin", isActive: true }, hasCafeteriaAccess: true };
  const storageHooks = { afterHead: undefined };
  class InventoryAccessError extends Error {}
  const supplies = new Map([
    ["fiin", { name: "Fiin", imageKey: null, isActive: true }],
    ["sonkor", { name: "Sonkor", imageKey: null, isActive: true }],
  ]);
  const tx = {
    inventorySupply: {
      async findUniqueOrThrow({ where }) {
        return { ...supplies.get(where.id) };
      },
      async updateMany({ where, data }) {
        const supply = supplies.get(where.id);
        if (supply.imageKey !== where.imageKey || !supply.isActive) return { count: 0 };
        supply.imageKey = data.imageKey;
        return { count: 1 };
      },
    },
  };
  class AwsClient {
    async fetch(url, options) {
      const key = decodeURIComponent(url.pathname.replace(/^\/photos\//, ""));
      if (options.method === "PUT") {
        assert.equal(options.headers["If-None-Match"], "*");
        assert.equal(Number(options.headers["Content-Length"]), options.body.byteLength);
        if (objects.has(key)) return new Response(null, { status: 412 });
        objects.set(key, {
          body: Buffer.from(options.body),
          contentType: options.headers["Content-Type"],
        });
        return new Response();
      }
      if (options.method === "DELETE") {
        objects.delete(key);
        return new Response();
      }
      assert.equal(options.cache, "no-store");
      reads.push({ method: options.method, key });
      const object = objects.get(key);
      if (!object) return new Response(null, { status: 404 });
      const headers = {
        "Content-Type": object.contentType,
        ETag: '"' + createHash("sha256").update(object.body).digest("hex") + '"',
      };
      if (options.method === "HEAD") {
        storageHooks.afterHead?.();
        return new Response(null, { headers });
      }
      assert.equal(options.method, "GET");
      return new Response(object.body, { headers });
    }
  }

  const storage = load(storageModule, {
    "node:crypto": { createHash },
    sharp,
    aws4fetch: { AwsClient },
    "server-only": {},
    "./supply-photo": keys,
  });
  const route = load(routeModule, {
    "node:crypto": { randomUUID: makeId, createHmac },
    "next/server": { NextResponse },
    "next/cache": { revalidatePath() {} },
    "@/lib/auth/current-user": { getCurrentUser: async () => session.user },
    "@/lib/auth/permissions": {
      PERMISSIONS: { ADMIN_ACCESS: "admin", INVENTORY_MANAGE: "manage", INVENTORY_VIEW: "view" },
      hasPermission: (_user, permission) => permission !== "view",
      canAccessStation: () => false,
    },
    "@/lib/inventory/cafeteria-context": {
      configureInventoryCafeteria: async () => {
        if (!session.hasCafeteriaAccess) throw new InventoryAccessError();
      },
      InventoryAccessError,
    },
    "@/lib/inventory/supply-photo": keys,
    "@/lib/inventory/supply-photo-storage": storage,
    "@/lib/prisma": { prisma: { $transaction: (callback) => callback(tx) } },
  }, extraEnv);

  function request(method, supplyId, imageKey, file, ifNoneMatch) {
    const path = keys.supplyPhotoUrl(supplyId, method === "GET" ? imageKey : undefined);
    const headers = { Origin: origin };
    if (method !== "GET") headers["If-Match"] = keys.supplyPhotoIfMatch(imageKey);
    if (ifNoneMatch !== undefined) headers["If-None-Match"] = ifNoneMatch;
    if (file) {
      headers[keys.supplyPhotoFilenameHeader] = encodeURIComponent(file.name);
      headers["Content-Type"] = file.claimedType ?? "application/octet-stream";
    }
    return route[method](new NextRequest(origin + path, { method, headers, body: file?.bytes }), {
      params: Promise.resolve({ supplyId }),
    });
  }
  return { objects, supplies, reads, session, storageHooks, request };
}

function image() {
  return sharp({ create: { width: 32, height: 24, channels: 3, background: "orange" } });
}

test("keeps verified image bytes, names, and content types through upload and read", async () => {
  const f = fixture();
  const largePng = await image().resize(1200, 1200).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(largePng.byteLength > 4 * 1024 * 1024);
  const samples = [
    ["Qaxwá (5 kg).JPG", "image/jpeg", await image().jpeg().toBuffer()],
    ["Bac.png", "image/png", largePng],
    ["Fiin.gif", "image/gif", await image().gif().toBuffer()],
    [
      "Sonkor.svg",
      "image/svg+xml",
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),
    ],
  ];
  let previous = null;
  for (const [name, contentType, bytes] of samples) {
    const created = await f.request("PUT", "fiin", previous, { name, bytes });
    assert.equal(created.status, 200);
    const { imageKey } = await created.json();
    const dot = name.lastIndexOf(".");
    assert.ok(imageKey.startsWith(name.slice(0, dot) + "--"));
    assert.ok(imageKey.endsWith(name.slice(dot)));
    assert.equal(f.objects.size, 1);
    assert.deepEqual(f.objects.get(imageKey), { contentType, body: bytes });
    const response = await f.request("GET", "fiin", imageKey);
    assert.equal(response.headers.get("content-type"), contentType);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    if (contentType === "image/svg+xml") {
      assert.match(response.headers.get("content-security-policy"), /^sandbox;/);
    }
    previous = imageKey;
  }
});

test("rejects a file disguised as an image and preserves the previous photo", async () => {
  const f = fixture();
  const legacy = randomUUID();
  const webp = await image().webp().toBuffer();
  f.supplies.get("fiin").imageKey = legacy;
  f.objects.set(`fiin/${legacy}/1200.webp`, { body: webp, contentType: "image/webp" });
  const result = await f.request("PUT", "fiin", legacy, {
    name: "fake.jpg",
    bytes: Buffer.from("This is not an image."),
    claimedType: "image/jpeg",
  });
  assert.equal(result.status, 400);
  assert.equal(f.supplies.get("fiin").imageKey, legacy);
  assert.equal(f.objects.size, 1);
  const response = await f.request("GET", "fiin", legacy);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp);

  const replaced = await f.request("PUT", "fiin", legacy, { name: "Fiin.webp", bytes: webp });
  assert.equal(replaced.status, 200);
  const { imageKey } = await replaced.json();
  assert.deepEqual([...f.objects.keys()], [imageKey]);
});

test("separates duplicate filenames and never deletes a key belonging to a rejected upload", async () => {
  let version = randomUUID();
  const f = fixture(() => version);
  const file = { name: "Fiin.png", bytes: await image().png().toBuffer() };
  const a = await f.request("PUT", "fiin", null, file);
  const { imageKey: firstKey } = await a.json();
  const collision = await f.request("PUT", "sonkor", null, file);
  assert.equal(collision.status, 503);
  assert.equal(f.supplies.get("sonkor").imageKey, null);
  assert.ok(f.objects.has(firstKey));
  version = randomUUID();
  const b = await f.request("PUT", "sonkor", null, file);
  assert.equal(b.status, 200);
  const { imageKey: secondKey } = await b.json();
  assert.notEqual(firstKey, secondKey);
  assert.equal((await f.request("DELETE", "fiin", secondKey)).status, 409);
  assert.equal((await f.request("DELETE", "fiin", firstKey)).status, 200);
  assert.equal(f.objects.has(firstKey), false);
  assert.ok(f.objects.has(secondKey));
});

test("revalidates stored image bytes using HTTP entity tags and one metadata read", async () => {
  const f = fixture();
  const bytes = await image().png().toBuffer();
  const uploaded = await f.request("PUT", "fiin", null, { name: "Fiin.png", bytes });
  assert.equal(uploaded.headers.get("cache-control"), "private, no-store");
  const { imageKey } = await uploaded.json();

  const first = await f.request("GET", "fiin", imageKey);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  assert.equal(first.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), bytes);
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[0-9a-f]{64}"$/);
  assert.deepEqual(
    f.reads.splice(0).map(({ method }) => method),
    ["GET"],
  );

  for (const validator of [etag, "W/" + etag, ', "other,tag", W/' + etag + ",", "*"]) {
    const unchanged = await f.request("GET", "fiin", imageKey, undefined, validator);
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.headers.get("cache-control"), "private, no-cache");
    assert.equal(unchanged.headers.get("etag"), etag);
    assert.equal(unchanged.body, null);
    assert.deepEqual(
      f.reads.splice(0).map(({ method }) => method),
      ["HEAD"],
    );
  }

  for (const [validator, reads] of [
    ['"different"', ["HEAD", "GET"]],
    [etag + ' "missing-comma"', ["GET"]],
    ["*, " + etag, ["GET"]],
    [undefined, ["GET"]],
  ]) {
    const current = await f.request("GET", "fiin", imageKey, undefined, validator);
    assert.equal(current.status, 200);
    assert.equal(current.headers.get("etag"), etag);
    assert.deepEqual(Buffer.from(await current.arrayBuffer()), bytes);
    assert.deepEqual(
      f.reads.splice(0).map(({ method }) => method),
      reads,
    );
  }
});

test("serves replacements and reports deletions at the original image URL", async () => {
  const f = fixture();
  const oldBytes = await image().png().toBuffer();
  const uploaded = await f.request("PUT", "fiin", null, { name: "Fiin.png", bytes: oldBytes });
  const { imageKey: originalKey } = await uploaded.json();
  const initial = await f.request("GET", "fiin", originalKey);
  const originalTag = initial.headers.get("etag");

  const bytes = await image().resize(12, 12).png().toBuffer();
  const replaced = await f.request("PUT", "fiin", originalKey, { name: "Fiin.png", bytes });
  const { imageKey: replacementKey } = await replaced.json();
  const updated = await f.request("GET", "fiin", originalKey, undefined, originalTag);
  assert.equal(updated.status, 200);
  assert.notEqual(updated.headers.get("etag"), originalTag);
  assert.deepEqual(Buffer.from(await updated.arrayBuffer()), bytes);
  const replacementTag = updated.headers.get("etag");

  const deleted = await f.request("DELETE", "fiin", replacementKey);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.headers.get("cache-control"), "private, no-store");
  f.reads.length = 0;
  const missing = await f.request("GET", "fiin", originalKey, undefined, replacementTag);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "private, no-store");
  assert.equal(missing.headers.get("etag"), null);
  assert.equal(f.reads.length, 0);
});

test("uses GET metadata after an R2 replacement and never validates a missing object", async () => {
  const f = fixture();
  const uploaded = await f.request("PUT", "fiin", null, {
    name: "Fiin.png",
    bytes: await image().png().toBuffer(),
  });
  const { imageKey } = await uploaded.json();
  const bytes = await image().jpeg().toBuffer();
  f.storageHooks.afterHead = () => {
    f.objects.set(imageKey, { body: bytes, contentType: "image/jpeg" });
  };

  const changed = await f.request("GET", "fiin", imageKey, undefined, '"older"');
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await changed.arrayBuffer()), bytes);
  const etag = changed.headers.get("etag");
  const unchanged = await f.request("GET", "fiin", imageKey, undefined, etag);
  assert.equal(unchanged.status, 304);

  f.objects.delete(imageKey);
  f.reads.length = 0;
  for (const validator of [etag, "*"]) {
    const missing = await f.request("GET", "fiin", imageKey, undefined, validator);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "private, no-store");
    assert.equal(missing.headers.get("etag"), null);
    assert.deepEqual(
      f.reads.splice(0).map(({ method }) => method),
      ["HEAD"],
    );
  }
});

test("validates access before reading private photo metadata", async () => {
  const f = fixture();
  const uploaded = await f.request("PUT", "fiin", null, {
    name: "Fiin.png",
    bytes: await image().png().toBuffer(),
  });
  const { imageKey } = await uploaded.json();
  const initial = await f.request("GET", "fiin", imageKey);
  const etag = initial.headers.get("etag");
  f.reads.length = 0;

  f.session.hasCafeteriaAccess = false;
  const wrongCafeteria = await f.request("GET", "fiin", imageKey, undefined, etag);
  assert.equal(wrongCafeteria.status, 404);
  assert.equal(wrongCafeteria.headers.get("cache-control"), "private, no-store");
  assert.equal(wrongCafeteria.headers.get("etag"), null);

  f.session.user = null;
  const signedOut = await f.request("GET", "fiin", imageKey, undefined, etag);
  assert.equal(signedOut.status, 403);
  assert.equal(signedOut.headers.get("cache-control"), "private, no-store");
  assert.equal(signedOut.headers.get("etag"), null);
  assert.equal(f.reads.length, 0);
});

test("CDN mode signs a redirect without reading R2 and still verifies authorization", async () => {
  const secret = "test-secret-for-inventory-cdn-00001";
  const f = fixture(randomUUID, {
    R2_SUPPLY_IMAGE_CDN_ORIGIN: "https://media.example.test",
    R2_SUPPLY_IMAGE_CDN_SECRET: secret,
  });
  const key = randomUUID();
  f.supplies.get("fiin").imageKey = key;
  const result = await f.request("GET", "fiin", key);
  assert.equal(result.status, 307);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  const location = new URL(result.headers.get("location"));
  assert.equal(location.origin, "https://media.example.test");
  assert.equal(location.pathname, "/inventory-photo");
  const objectKey = "fiin/" + key + "/1200.webp";
  assert.equal(location.searchParams.get("key"), objectKey);
  const expires = Number(location.searchParams.get("expires"));
  assert.ok(expires > Date.now() / 1000 && expires <= Date.now() / 1000 + 300);
  assert.equal(location.searchParams.get("sig"), createHmac("sha256", secret)
    .update(JSON.stringify(["inventory-photo-v1", objectKey, expires])).digest("hex"));
  assert.equal(f.reads.length, 0);
  f.session.hasCafeteriaAccess = false;
  assert.equal((await f.request("GET", "fiin", key)).status, 404);
  f.session.user = null;
  assert.equal((await f.request("GET", "fiin", key)).status, 403);
});
