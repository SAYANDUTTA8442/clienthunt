import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { UserError, createUser, listUsers } from "@/lib/users";
import { logActivity, staffActor } from "@/lib/activity";

export const dynamic = "force-dynamic";

// Account management is OWNER-ONLY (the manage_users permission) - admins get 403.
export async function GET() {
  const me = await guard("manage_users");
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ users: await listUsers(), meId: me.id });
}

export async function POST(req: Request) {
  const me = await guard("manage_users");
  if (me instanceof NextResponse) return me;
  const b = await req.json().catch(() => null);
  try {
    const u = await createUser({
      username: b?.username, displayName: b?.displayName, role: b?.role, password: b?.password, createdBy: me.id,
    });
    await logActivity(staffActor(me), "USER_CREATED", { username: u.username, role: u.role, passwordGenerated: u.generated }, req);
    // The password is returned exactly once (only its hash is stored) so the owner can hand it over.
    return NextResponse.json({ ok: true, user: { id: u.id, username: u.username, role: u.role }, password: u.password, generated: u.generated });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
