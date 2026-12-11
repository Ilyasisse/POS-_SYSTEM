import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";

type AdminCatalogCounts = Readonly<{
  categories: number;
  products: number;
  modifiers: number;
  modifierGroups: number;
  staff: number;
  tables: number;
}>;

const CACHE_TTL_MS = 30_000;
let snapshot: { counts: AdminCatalogCounts; expiresAt: number } | undefined;
let pending: Promise<AdminCatalogCounts> | undefined;

async function loadCounts(): Promise<AdminCatalogCounts> {
  const [categories, products, modifiers, modifierGroups, staff, tables] = await Promise.all([
    prisma.category.count(),
    prisma.product.count(),
    prisma.modifier.count(),
    prisma.modifierGroup.count(),
    prisma.staff.count(),
    prisma.table.count(),
  ]);
  return Object.freeze({ categories, products, modifiers, modifierGroups, staff, tables });
}

export async function getAdminCatalogCounts(): Promise<AdminCatalogCounts> {
  await requirePermission(PERMISSIONS.ADMIN_ACCESS);

  // Only shared catalog totals are cached, per warm process in this single-cafe
  // application. Tenant scoping must become part of the key if this loader is ported.
  if (snapshot && Date.now() < snapshot.expiresAt) return snapshot.counts;
  if (pending) return pending;

  pending = loadCounts().then((counts) => {
    snapshot = { counts, expiresAt: Date.now() + CACHE_TTL_MS };
    return counts;
  });
  try {
    return await pending;
  } finally {
    pending = undefined;
  }
}
