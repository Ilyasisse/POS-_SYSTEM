"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";

export async function createActiveTableFromAdmin(formData: FormData) {
  await requirePermission(PERMISSIONS.TABLE_MANAGE);

  const tableName = String(formData.get("tableName") ?? "").trim();

  if (!tableName) {
    redirect("/admin/tables?tableStatus=invalid_table");
  }

  let tableStatus = "table_created";

  try {
    await prisma.table.create({
      data: {
        name: tableName,
        isActive: true,
      },
    });

    revalidatePath("/admin/tables");
    revalidatePath("/cashiers");
    revalidatePath("/cashiers/order");
    revalidatePath("/manager");
  } catch (error) {
    console.error("Failed to create table:", error);
    tableStatus =
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
        ? "duplicate_table"
        : "table_create_failed";
  }

  redirect(`/admin/tables?tableStatus=${tableStatus}`);
}
