import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { q1 } from "@/lib/db";
import { normalizeCode, normalizeEmail } from "@/lib/codes";
import { startTeamSession } from "@/lib/auth";
import { clientIp, limited } from "@/lib/ratelimit";
import { logActivity, teamActor } from "@/lib/activity";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const GENERIC = "Wrong team code, email or password. Passwords are emailed to the team leader after check-in.";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const code = normalizeCode(String(body?.code ?? ""));
  const email = normalizeEmail(String(body?.email ?? ""));
  const password = String(body?.password ?? "");
  if (!code || !email || !password) return NextResponse.json({ error: "Fill in all three fields." }, { status: 400 });

  if ((await limited(`login:${clientIp(req)}:${code}`, 8, 5 * 60_000)) || (await limited(`login:code:${code}`, 30, 5 * 60_000)))
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });

  const team = await q1<{ id: string; name: string; code: string; password_hash: string | null; checked_in_at: Date | null }>(
    `SELECT t.id, t.name, t.code, t.password_hash, t.checked_in_at FROM teams t
     WHERE t.code=$1 AND EXISTS (SELECT 1 FROM members m WHERE m.team_id=t.id AND m.email=$2)`,
    [code, email],
  );

  // Always run one bcrypt compare so response time doesn't reveal which part was wrong.
  const ok = await bcrypt.compare(password, team?.password_hash ?? DUMMY_HASH);
  if (!team || !team.password_hash || !team.checked_in_at || !ok) {
    // The reason goes to the organisers' log only; the team always sees the same generic message.
    const reason = !team ? "unknown code/email" : !team.checked_in_at ? "not checked in" : "wrong password";
    await logActivity({ type: "ANON", name: code }, "TEAM_LOGIN_FAILED", { code, reason }, req);
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }

  await startTeamSession(team.id);
  await logActivity(teamActor(team), "TEAM_LOGIN", {}, req);
  return NextResponse.json({ ok: true });
}
