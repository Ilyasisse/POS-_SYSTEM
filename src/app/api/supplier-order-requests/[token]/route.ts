// FROZEN (PR #214): endpoint deliberately disabled; original implementation is in docs/frozen-code.
import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "Supplier features are temporarily paused." }, { status: 410 });
}
