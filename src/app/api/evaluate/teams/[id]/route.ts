import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q, q1 } from "@/lib/db";
import { can, scorePerm } from "@/lib/permissions";
import { logActivity, staffActor } from "@/lib/activity";
import { CATEGORIES, isCategory, validMarks, type Category } from "@/lib/scoring";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Save or clear ONE category mark:  PUT { category: "DEMO" | "WEB" | "GRAPHICS", marks: number | null }
 * The role decides which categories are allowed (see permissions.ts); the database also enforces each maximum.
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await guard("evaluate");
  if (me instanceof NextResponse) return me;

  const body = await req.json().catch(() => null);
  if (!isCategory(body?.category)) return NextResponse.json({ error: "Unknown category." }, { status: 422 });
  const cat: Category = body.category;
  if (!can(me.role, scorePerm(cat)))
    return NextResponse.json({ error: `Your role can't score ${CATEGORIES[cat].label}.` }, { status: 403 });

  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });

  const { max, label } = CATEGORIES[cat];
  const marks = validMarks(body.marks, max);
  if (marks === "invalid")
    return NextResponse.json({ error: `${label} marks must be between 0 and ${max}, in steps of 0.5.` }, { status: 422 });

  const team = await q1<{ checked_in_at: Date | null; name: string; code: string; submitted: boolean }>(
    "SELECT t.checked_in_at, t.name, t.code, EXISTS (SELECT 1 FROM submissions s WHERE s.team_id=t.id) AS submitted FROM teams t WHERE t.id=$1",
    [id],
  );
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  if (!team.checked_in_at) return NextResponse.json({ error: "That team hasn't checked in." }, { status: 409 });
  // Web and graphics are marks FOR the submission, so there has to be one. The demo can be marked regardless.
  if (cat !== "DEMO" && !team.submitted) return NextResponse.json({ error: "That team hasn't submitted yet." }, { status: 409 });

  if (marks === null) {
    await q("DELETE FROM scores WHERE team_id=$1 AND category=$2", [id, cat]);
    await logActivity(staffActor(me), "SCORE_CLEARED", { team: team.name, code: team.code, category: cat }, req);
    return NextResponse.json({ ok: true, category: cat, marks: null });
  }
  await q(
    `INSERT INTO scores(team_id, category, marks, scored_by, scored_by_name) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (team_id, category) DO UPDATE
       SET marks=EXCLUDED.marks, scored_by=EXCLUDED.scored_by, scored_by_name=EXCLUDED.scored_by_name, updated_at=now()`,
    [id, cat, marks, me.id, me.name],
  );
  await logActivity(staffActor(me), "SCORE_SAVED", { team: team.name, code: team.code, category: cat, marks }, req);
  return NextResponse.json({ ok: true, category: cat, marks });
}
