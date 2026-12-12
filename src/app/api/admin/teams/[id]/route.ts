import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { logActivity, staffActor } from "@/lib/activity";
import { q, q1, tx } from "@/lib/db";
import { isUuid } from "@/lib/ids";
import { cleanMembers, cleanSemester, cleanTeamName } from "@/lib/teamdata";
import { errorFields, logger } from "@/lib/log";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
type TeamDetail = { id: string; code: string; name: string; semester: string | null; checked_in_at: Date | null; onspot: boolean };

const TEAM_SQL = "SELECT id, code, name, semester, checked_in_at, (source_key LIKE 'onspot:%') AS onspot FROM teams WHERE id=$1";
const MEMBERS_SQL = "SELECT id, name, email, phone, is_leader AS \"isLeader\", attended FROM members WHERE team_id=$1 ORDER BY is_leader DESC, name";

/** Everything the editor needs about one team. */
export async function GET(_req: Request, ctx: Ctx) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const team = await q1<TeamDetail>(TEAM_SQL, [id]);
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  return NextResponse.json({ team, members: await q(MEMBERS_SQL, [id]) });
}

/**
 * Admins and the owner can change any team's details. Send only what changes:
 *   name, semester, members (the FULL list: entries with an `id` update that person, entries without one are added,
 *   anyone left out is removed). Exactly one leader is required. The team code, QR token, check-in state, password,
 *   submission and marks are never touched here.
 */
export async function PATCH(req: Request, ctx: Ctx) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const name = b.name === undefined ? null : cleanTeamName(b.name);
  if (name && !name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
  const semester = b.semester === undefined ? null : cleanSemester(b.semester);
  if (semester && !semester.ok) return NextResponse.json({ error: semester.error }, { status: 400 });
  const members = b.members === undefined ? null : cleanMembers(b.members);
  if (members && !members.ok) return NextResponse.json({ error: members.error }, { status: 400 });
  if (!name && !semester && !members) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });

  try {
    const out = await tx(async (c) => {
      const t = (await c.query<TeamDetail>(`${TEAM_SQL} FOR UPDATE`, [id])).rows[0];
      if (!t) return { status: 404 as const, error: "Team not found" };
      const changed: Record<string, unknown> = {};

      if (name && name.value !== t.name) {
        await c.query("UPDATE teams SET name=$2 WHERE id=$1", [id, name.value]);
        changed.name = { from: t.name, to: name.value };
      }
      if (semester && semester.value !== t.semester) {
        await c.query("UPDATE teams SET semester=$2 WHERE id=$1", [id, semester.value]);
        changed.semester = true;
      }
      if (members) {
        const existing = (await c.query<{ id: string }>("SELECT id FROM members WHERE team_id=$1", [id])).rows.map((m) => m.id);
        const known = new Set(existing);
        const keep = new Set(members.value.flatMap((m) => (m.id ? [m.id] : [])));
        if ([...keep].some((mid) => !known.has(mid))) return { status: 400 as const, error: "A member does not belong to this team. Reload and try again." };
        const removed = existing.filter((mid) => !keep.has(mid));
        if (removed.length) await c.query("DELETE FROM members WHERE team_id=$1 AND id = ANY($2::uuid[])", [id, removed]);
        // Clear the leader flag first so the one-leader rule is never violated half-way through.
        await c.query("UPDATE members SET is_leader=false WHERE team_id=$1", [id]);
        // Attendance only exists once the team has checked in. Then: an explicit Present/Absent from the editor wins,
        // an existing person with no value keeps what the gate recorded, and a NEW person defaults to present
        // (an admin adding someone to a team that is already here is adding someone who is here).
        const checkedIn = t.checked_in_at !== null;
        let added = 0;
        for (const m of members.value) {
          if (m.id) await c.query(
            "UPDATE members SET name=$3, email=$4, phone=$5, is_leader=$6, attended = CASE WHEN $7::boolean IS NULL THEN attended ELSE $7 END WHERE id=$1 AND team_id=$2",
            [m.id, id, m.name, m.email, m.phone || null, m.isLeader, checkedIn ? (m.attended ?? null) : null]);
          else { await c.query("INSERT INTO members(team_id,name,email,phone,is_leader,attended) VALUES($1,$2,$3,$4,$5,$6)",
            [id, m.name, m.email, m.phone || null, m.isLeader, checkedIn ? (m.attended ?? true) : null]); added++; }
        }
        changed.members = { total: members.value.length, added, removed: removed.length };
      }
      return { status: 200 as const, code: t.code, changed };
    });
    if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
    if (Object.keys(out.changed).length) await logActivity(staffActor(me), "TEAM_UPDATED", { team: out.code, ...out.changed }, req);
    return NextResponse.json({ ok: true, changed: Object.keys(out.changed) });
  } catch (e) {
    logger.error("team update failed", errorFields(e));
    return NextResponse.json({ error: "Could not save the changes." }, { status: 500 });
  }
}
