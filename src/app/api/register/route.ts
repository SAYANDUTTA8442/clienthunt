import { NextResponse } from "next/server";
import { startTeamSession } from "@/lib/auth";
import { clientIp, limited } from "@/lib/ratelimit";
import { logActivity, teamActor } from "@/lib/activity";
import { isOnspotOpen } from "@/lib/settings";
import { cleanMembers, cleanSemester, cleanTeamName } from "@/lib/teamdata";
import { registerOnspot } from "@/lib/onspot";
import { errorFields, logger } from "@/lib/log";

export const dynamic = "force-dynamic";

/** PUBLIC. On-spot registration: only works while an admin has opened it, and is rate limited per IP and overall. */
export async function POST(req: Request) {
  if (!(await isOnspotOpen())) return NextResponse.json({ error: "On-spot registration is closed. Please ask the organisers." }, { status: 403 });

  if ((await limited(`register:${clientIp(req)}`, 5, 10 * 60_000)) || (await limited("register:all", 300, 60 * 60_000)))
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const name = cleanTeamName(body.name);
  if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
  const semester = cleanSemester(body.semester);
  if (!semester.ok) return NextResponse.json({ error: semester.error }, { status: 400 });
  const members = cleanMembers(body.members);
  if (!members.ok) return NextResponse.json({ error: members.error }, { status: 400 });

  try {
    const r = await registerOnspot(name.value, semester.value, members.value);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await startTeamSession(r.team.id);
    await logActivity(teamActor(r.team), "TEAM_REGISTERED_ONSPOT", { code: r.team.code, members: members.value.length }, req);
    return NextResponse.json({ ok: true, code: r.team.code, name: r.team.name });
  } catch (e) {
    logger.error("onspot registration failed", errorFields(e));
    return NextResponse.json({ error: "Could not register right now. Please try again or ask the organisers." }, { status: 500 });
  }
}
