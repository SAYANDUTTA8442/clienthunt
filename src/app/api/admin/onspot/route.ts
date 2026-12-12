import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { logActivity, staffActor } from "@/lib/activity";
import { isOnspotOpen, setSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ open: await isOnspotOpen() });
}

/** Body: { open: boolean }. Owner and admins can open or close on-spot registration. */
export async function PUT(req: Request) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.open !== "boolean") return NextResponse.json({ error: "Send { open: true | false }" }, { status: 400 });
  const was = await isOnspotOpen();
  await setSetting("onspotOpen", b.open ? "true" : "false");
  if (was !== b.open) await logActivity(staffActor(me), "ONSPOT_TOGGLED", { from: was, to: b.open }, req);
  return NextResponse.json({ ok: true, open: b.open });
}
