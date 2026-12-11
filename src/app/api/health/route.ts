import { NextResponse } from "next/server";
import { pingDb } from "@/lib/db";
import { errorFields, logger } from "@/lib/log";

export const dynamic = "force-dynamic";

/** For uptime monitors / a quick "is the database reachable" check. Public, but reveals nothing beyond up/down and latency. */
export async function GET() {
  try {
    const dbMs = await pingDb();
    return NextResponse.json({ ok: true, dbMs }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    logger.error("health check failed", errorFields(e));
    return NextResponse.json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
