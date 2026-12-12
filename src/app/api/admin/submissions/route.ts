import Papa from "papaparse";
import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { getBaseUrl } from "@/lib/baseurl";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";

// Spreadsheet apps execute cells starting with = + - @ ; neutralise user-supplied text.
const safe = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export async function GET() {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const base = await getBaseUrl();

  const rows = await q<{
    team_id: string; code: string; name: string; leader_email: string; project_url: string | null; project_kind: string | null;
    project_check: string | null; logo_mode: string | null; logo_drive_url: string | null; logo_check: string | null; updated_at: Date;
    created_at: Date; demo: number | null; web: number | null; graphics: number | null; total: number | null;
  }>(
    `SELECT t.id AS team_id, t.code, t.name, l.email AS leader_email, s.project_url, s.project_kind, s.project_check,
            s.logo_mode, s.logo_drive_url, s.logo_check, s.updated_at, s.created_at, sc.demo, sc.web, sc.graphics, sc.total
     FROM submissions s JOIN teams t ON t.id=s.team_id JOIN members l ON l.team_id=t.id AND l.is_leader
     LEFT JOIN LATERAL (
       SELECT max(marks) FILTER (WHERE category='DEMO')::float8     AS demo,
              max(marks) FILTER (WHERE category='WEB')::float8      AS web,
              max(marks) FILTER (WHERE category='GRAPHICS')::float8 AS graphics,
              sum(marks)::float8 AS total
       FROM scores WHERE team_id = t.id) sc ON true
     ORDER BY s.created_at`,
  );

  const csv = Papa.unparse(
    rows.map((r) => ({
      team_code: r.code,
      team_name: safe(r.name),
      leader_email: r.leader_email,
      project_url: safe(r.project_url),
      project_kind: r.project_kind,
      project_check: r.project_check,
      logo_source: r.logo_mode,
      logo_link: r.logo_mode === "DRIVE" ? safe(r.logo_drive_url) : r.logo_mode === "UPLOAD" ? `${base}/api/logo/${r.team_id}` : "",
      first_submitted_at: r.created_at.toISOString(),
      last_updated_at: r.updated_at.toISOString(),
      demo_marks_out_of_10: r.demo ?? "",
      web_marks_out_of_25: r.web ?? "",
      graphics_marks_out_of_15: r.graphics ?? "",
      total_out_of_50: r.total ?? "",
    })),
  );
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="client-hunt-submissions.csv"',
    },
  });
}
