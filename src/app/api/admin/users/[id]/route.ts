import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { UserError, updateUser } from "@/lib/users";
import { logActivity, staffActor } from "@/lib/activity";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await guard("manage_users");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "User not found." }, { status: 404 });
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const r = await updateUser(id, {
      displayName: b.displayName, role: b.role, active: b.active, resetPassword: b.resetPassword,
    }, me.id);
    // What changed - never the password itself.
    const changes: Record<string, unknown> = {};
    if (b.displayName !== undefined) changes.displayName = String(b.displayName).slice(0, 60);
    if (b.role !== undefined) changes.role = b.role;
    if (b.active !== undefined) changes.active = b.active;
    if (b.resetPassword !== undefined && b.resetPassword !== false) changes.passwordReset = true;
    await logActivity(staffActor(me), "USER_UPDATED", { userId: id, ...changes }, req);
    return NextResponse.json({ ok: true, password: r.newPassword });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
