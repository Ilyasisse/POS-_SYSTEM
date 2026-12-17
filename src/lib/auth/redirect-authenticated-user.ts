import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { findAppUser } from "@/lib/auth/app-user";
import {
  validateCustomerReturnPath,
  type CustomerReturnPath,
} from "@/lib/auth/customer-return-path";

export async function redirectAuthenticatedUser(next: CustomerReturnPath | null = null) {
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  // Keep login routes from rendering stale UI before /auth/redirect chooses the user's destination.
  if (!error && user) {
    if (next) {
      const profile = await findAppUser(user.id);
      if (profile?.role === "CUSTOMER" && profile.isActive)
        redirect(validateCustomerReturnPath(next) ?? "/auth/redirect");
    }
    redirect("/auth/redirect");
  }
}
