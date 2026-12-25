import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

function load(script, dependencies = {}) {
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

function fixture(makeId = randomUUID) {
  const objects = new Map();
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
      const object = objects.get(key);
      return object
        ? new Response(object.body, { headers: { "Content-Type": object.contentType } })
        : new Response(null, { status: 404 });
    }
  }

  const storage = load(storageModule, {
    sharp,
    aws4fetch: { AwsClient },
    "server-only": {},
    "./supply-photo": keys,
  });
  const route = load(routeModule, {
    "node:crypto": { randomUUID: makeId },
    "next/server": { NextResponse },
    "next/cache": { revalidatePath() {} },
    "@/lib/auth/current-user": { getCurrentUser: async () => ({ id: "admin", isActive: true }) },
    "@/lib/auth/permissions": {
      PERMISSIONS: { ADMIN_ACCESS: "admin", INVENTORY_MANAGE: "manage", INVENTORY_VIEW: "view" },
      hasPermission: (_user, permission) => permission !== "view",
      canAccessStation: () => false,
    },
    "@/lib/inventory/cafeteria-context": {
      configureInventoryCafeteria: async () => {},
      InventoryAccessError: class extends Error {},
    },
    "@/lib/inventory/supply-photo": keys,
    "@/lib/inventory/supply-photo-storage": storage,
    "@/lib/prisma": { prisma: { $transaction: (callback) => callback(tx) } },
  });

  function request(method, supplyId, imageKey, file) {
    const path = keys.supplyPhotoUrl(supplyId, method === "GET" ? imageKey : undefined);
    const headers = { Origin: origin, "If-Match": keys.supplyPhotoIfMatch(imageKey) };
    if (file) {
      headers[keys.supplyPhotoFilenameHeader] = encodeURIComponent(file.name);
      headers["Content-Type"] = file.claimedType ?? "application/octet-stream";
    }
    return route[method](new NextRequest(origin + path, { method, headers, body: file?.bytes }), {
      params: Promise.resolve({ supplyId }),
    });
  }
  return { objects, supplies, request };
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
