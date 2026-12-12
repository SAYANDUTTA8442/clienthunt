import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { q } from "@/lib/db";
import { normalizeCode, normalizeEmail } from "@/lib/codes";
import { startTeamSession } from "@/lib/auth";
import { clientIp, limited } from "@/lib/ratelimit";
import { logActivity, teamActor } from "@/lib/activity";
import { teamCodeRequired, teamLoginMode, teamPasswordRequired } from "@/lib/teamlogin";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const GENERIC = "We could not sign you in. Check the details, and make sure your team has checked in at the gate.";

type TeamRow = { id: string; name: string; code: string; password_hash: string | null; checked_in_at: Date | null };

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const mode = teamLoginMode();
  const code = normalizeCode(String(body?.code ?? ""));
  const email = normalizeEmail(String(body?.email ?? ""));
  const password = String(body?.password ?? "");
  if (!email || (teamCodeRequired() && !code) || (teamPasswordRequired() && !password))
    return NextResponse.json({ error: mode === "password" ? "Fill in all three fields." : mode === "code-email" ? "Fill in both fields." : "Enter your email." }, { status: 400 });

  const ip = clientIp(req);
  if ((await limited(`login:${ip}:${code || email}`, 8, 5 * 60_000)) || (await limited(`login:${code ? "code" : "email"}:${code || email}`, 30, 5 * 60_000)))
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });

  const rows = await q<TeamRow>(
    `SELECT t.id, t.name, t.code, t.password_hash, t.checked_in_at FROM teams t
     WHERE ($1 = '' OR t.code=$1) AND EXISTS (SELECT 1 FROM members m WHERE m.team_id=t.id AND m.email=$2)
       AND ($3::boolean = false OR t.checked_in_at IS NOT NULL)
     ORDER BY t.code LIMIT 2`,
    [code, email, mode === "email-only"],
  );
  // One email can belong to several teams; only then do we ask for the code.
  if (mode === "email-only" && rows.length > 1)
    return NextResponse.json({ error: "This email is registered in more than one team. Enter your team code as well.", needCode: true }, { status: 409 });
  const team = rows[0] ?? null;

  // Always run one bcrypt compare so response time doesn't reveal which part was wrong.
  const passwordOk = await bcrypt.compare(password, team?.password_hash ?? DUMMY_HASH);
  const ok = mode === "password" ? passwordOk && !!team?.password_hash : true;
  if (!team || !team.checked_in_at || !ok) {
    // The reason goes to the organisers' log only; the team always sees the same generic message.
    const reason = !team ? "unknown code/email" : !team.checked_in_at ? "not checked in" : "wrong password";
    await logActivity({ type: "ANON", name: code || email }, "TEAM_LOGIN_FAILED", { code, reason }, req);
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }

  await startTeamSession(team.id);
  await logActivity(teamActor(team), "TEAM_LOGIN", { mode }, req);
  return NextResponse.json({ ok: true });
}
