import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { getBaseUrl } from "@/lib/baseurl";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;

  const teams = await q(
    `SELECT t.id, t.code, t.name, t.semester, t.checked_in_at, (t.source_key LIKE 'onspot:%') AS onspot,
            (t.password_hash IS NOT NULL) AS has_password,
            l.name AS leader_name, l.email AS leader_email,
            (SELECT count(*)::int FROM members m WHERE m.team_id=t.id) AS member_count,
            (SELECT count(*)::int FROM members m WHERE m.team_id=t.id AND m.attended) AS present_count,
            (SELECT status FROM mail_jobs j WHERE j.team_id=t.id AND j.type='QR' ORDER BY created_at DESC LIMIT 1) AS qr_mail,
            (SELECT status FROM mail_jobs j WHERE j.team_id=t.id AND j.type='CREDENTIALS' ORDER BY created_at DESC LIMIT 1) AS creds_mail,
            (SELECT last_error FROM mail_jobs j WHERE j.team_id=t.id AND j.status<>'SENT' AND j.last_error IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS mail_error,
            s.project_url, s.project_check, s.logo_mode, s.logo_check, s.updated_at AS submitted_at,
            sc.demo, sc.web, sc.graphics, sc.total
     FROM teams t
     JOIN members l ON l.team_id=t.id AND l.is_leader
     LEFT JOIN submissions s ON s.team_id=t.id
     LEFT JOIN LATERAL (
       SELECT max(marks) FILTER (WHERE category='DEMO')::float8     AS demo,
              max(marks) FILTER (WHERE category='WEB')::float8      AS web,
              max(marks) FILTER (WHERE category='GRAPHICS')::float8 AS graphics,
              sum(marks)::float8 AS total
       FROM scores WHERE team_id = t.id) sc ON true
     ORDER BY t.name`,
  );
  const [stats] = await q(
    `SELECT count(*)::int AS total,
            count(checked_in_at)::int AS checked_in,
            (SELECT count(*)::int FROM submissions) AS submitted,
            (SELECT count(*)::int FROM mail_jobs WHERE status IN ('PENDING','SENDING')) AS mail_pending,
            (SELECT count(*)::int FROM mail_jobs WHERE status='FAILED') AS mail_failed
     FROM teams`,
  );
  const base = await getBaseUrl({ remember: true });
  return NextResponse.json({ teams, stats, site: { base, login: `${base}/login`, submit: `${base}/submit` } });
}
