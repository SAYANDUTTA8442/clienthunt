import { NextResponse } from "next/server";
import { getStaff, startStaffSession } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { logActivity, staffActor } from "@/lib/activity";
import { UserError, changeOwnPassword } from "@/lib/users";

/** Any signed-in staff member can change their OWN password. */
export async function POST(req: Request) {
  const me = await getStaff();
  if (!me) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (await limited(`pw:${me.id}`, 6, 10 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });

  const body = await req.json().catch(() => null);
  try {
    const sv = await changeOwnPassword(me.id, String(body?.current ?? ""), body?.next);
    await startStaffSession(me.id, sv); // old sessions on other devices end; this one continues
    await logActivity(staffActor(me), "STAFF_PASSWORD_CHANGED", {}, req);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
