import Papa from "papaparse";
import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q } from "@/lib/db";
import { csvSafe as safe } from "@/lib/csvsafe";
import { buildStandings, type ScoreRow } from "@/lib/leaderboard";
import { CATEGORIES, TOTAL_MAX } from "@/lib/scoring";

export const dynamic = "force-dynamic";

/**
 * Final winners' leaderboard (admin / owner only - evaluators stay blind to other categories).
 *   (default) JSON    ?format=csv   download
 * Includes every checked-in team plus any team that has marks.
 */
export async function GET(req: Request) {
  const me = await guard("see_all_scores");
  if (me instanceof NextResponse) return me;
  const csv = new URL(req.url).searchParams.get("format") === "csv";

  const rows = await q<ScoreRow>(
    `SELECT t.id AS team_id, t.code, t.name, t.semester, l.name AS leader_name, l.email AS leader_email,
            (SELECT count(*)::int FROM members m WHERE m.team_id=t.id) AS member_count,
            (SELECT count(*)::int FROM members m WHERE m.team_id=t.id AND m.attended) AS present_count,
            (t.checked_in_at IS NOT NULL) AS checked_in,
            sc.demo, sc.web, sc.graphics, s.created_at AS first_submitted_at
     FROM teams t
     JOIN members l ON l.team_id=t.id AND l.is_leader
     LEFT JOIN submissions s ON s.team_id=t.id
     LEFT JOIN LATERAL (
       SELECT max(marks) FILTER (WHERE category='DEMO')::float8     AS demo,
              max(marks) FILTER (WHERE category='WEB')::float8      AS web,
              max(marks) FILTER (WHERE category='GRAPHICS')::float8 AS graphics
       FROM scores WHERE team_id = t.id) sc ON true
     WHERE t.checked_in_at IS NOT NULL OR sc.demo IS NOT NULL OR sc.web IS NOT NULL OR sc.graphics IS NOT NULL`,
  );
  const standings = buildStandings(rows);

  if (!csv) {
    return NextResponse.json({
      max: TOTAL_MAX,
      ranked: standings.filter((s) => s.complete).length,
      pending: standings.filter((s) => !s.complete).length,
      standings,
    });
  }

  const body = Papa.unparse(
    standings.map((s) => ({
      rank: s.rank ?? "",
      team_code: s.code,
      team_name: safe(s.name),
      semester: safe(s.semester),
      leader_name: safe(s.leaderName),
      leader_email: safe(s.leaderEmail),
      members_present: s.checkedIn && s.presentCount > 0 ? `${s.presentCount}/${s.memberCount}` : "",
      [`demo_out_of_${CATEGORIES.DEMO.max}`]: s.demo ?? "",
      [`web_out_of_${CATEGORIES.WEB.max}`]: s.web ?? "",
      [`graphics_out_of_${CATEGORIES.GRAPHICS.max}`]: s.graphics ?? "",
      [`total_out_of_${TOTAL_MAX}`]: s.marked ? s.total : "",
      status: !s.complete ? `PENDING (${s.marked}/3 marked)` : s.tied ? "TIED" : "FINAL",
    })),
  );
  return new NextResponse("﻿" + body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="client-hunt-final-leaderboard.csv"',
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
}
