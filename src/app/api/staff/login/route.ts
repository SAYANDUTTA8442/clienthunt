import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { endStaffSession, getStaff, startStaffSession } from "@/lib/auth";
import { logActivity, staffActor } from "@/lib/activity";
import { q, q1 } from "@/lib/db";
import { homePath, isRole } from "@/lib/permissions";
import { clientIp, limited } from "@/lib/ratelimit";
import { normalizeUsername } from "@/lib/users";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const GENERIC = "Wrong username or password.";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const username = normalizeUsername(body?.username) ?? "";
  const password = String(body?.password ?? "");
  if (!username || !password) return NextResponse.json({ error: GENERIC }, { status: 401 });

  if ((await limited(`staff:ip:${clientIp(req)}`, 60, 5 * 60_000)) || (await limited(`staff:user:${username}`, 12, 5 * 60_000)))
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });

  const u = await q1<{ id: string; display_name: string; role: string; password_hash: string; active: boolean; session_version: number }>(
    "SELECT id, display_name, role, password_hash, active, session_version FROM staff_users WHERE username=$1",
    [username],
  );
  // One bcrypt compare on every path, so timing doesn't reveal whether the username exists.
  const ok = await bcrypt.compare(password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !u.active || !ok || !isRole(u.role)) {
    const reason = !u ? "unknown username" : !ok ? "wrong password" : "account disabled";
    await logActivity({ type: "ANON", name: username }, "STAFF_LOGIN_FAILED", { username, reason }, req);
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }

  await q("UPDATE staff_users SET last_login_at=now() WHERE id=$1", [u.id]);
  await startStaffSession(u.id, u.session_version);
  await logActivity(staffActor({ id: u.id, name: u.display_name, role: u.role }), "STAFF_LOGIN", {}, req);
  return NextResponse.json({ ok: true, role: u.role, home: homePath(u.role) });
}

export async function DELETE(req: Request) {
  const me = await getStaff();
  await endStaffSession();
  if (me) await logActivity(staffActor(me), "STAFF_LOGOUT", {}, req);
  return NextResponse.json({ ok: true });
}
