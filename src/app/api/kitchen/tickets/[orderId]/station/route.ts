import { after, type NextRequest, NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/api-authorization";
import { canAccessStation, PERMISSIONS } from "@/lib/auth/permissions";
import {
  KitchenTicketMutationError,
  updateKitchenTicketStation,
} from "@/lib/kitchen/kitchen-tickets";
import { normalizeKitchenStation } from "@/lib/kitchen/kitchen-socket";
import { getPostHogClient } from "@/lib/posthog-server";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  const authorization = await authorizeApi(PERMISSIONS.KITCHEN_TICKET_UPDATE);
  if (!authorization.ok) return authorization.response;

  const body = (await request.json().catch(() => null)) as {
    station?: unknown;
    status?: unknown;
  } | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const station = normalizeKitchenStation(typeof body.station === "string" ? body.station : null);
  const { status } = body;
  if (!station || (status !== "new" && status !== "in_progress" && status !== "done")) {
    return NextResponse.json(
      { error: "A valid kitchen station and status are required." },
      { status: 400 },
    );
  }

  const { user } = authorization;
  if (!canAccessStation(user, [station])) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const { orderId } = await context.params;
  try {
    await updateKitchenTicketStation({
      orderId,
      station,
      status,
      actorUserId: user.id,
    });
  } catch (error) {
    if (error instanceof KitchenTicketMutationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("Kitchen station update failed:", error);
    return NextResponse.json({ error: "Could not update kitchen ticket." }, { status: 500 });
  }

  after(async () => {
    try {
      const posthog = getPostHogClient();
      if (!posthog) return;

      posthog.capture({
        distinctId: user.id,
        event: "kitchen_ticket_status_updated",
        properties: { order_id: orderId, station, status, staff_role: user.role },
      });
      await posthog.flush();
    } catch (error) {
      console.error("Kitchen station analytics failed:", error);
    }
  });

  return NextResponse.json({ ok: true });
}
