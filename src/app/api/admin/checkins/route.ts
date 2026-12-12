import Papa from "papaparse";
import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q } from "@/lib/db";
import { csvSafe as safe } from "@/lib/csvsafe";

export const dynamic = "force-dynamic";

const IST = "Asia/Kolkata";
const istTime = (d: Date) => d.toLocaleString("en-IN", { timeZone: IST, hour12: false });

type Row = {
  team_code: string; team_name: string; semester: string | null; onspot: boolean; checked_in_at: Date;
  team_size: number; team_present: number;
  member_name: string; member_email: string; member_phone: string | null; is_leader: boolean; attended: boolean | null;
  leader_name: string; leader_email: string; leader_phone: string | null;
};

/**
 * Export of everyone on a team that has checked in, one row per member, with the team's details on each row.
 *   (default)        every member of every checked-in team, with a Present / Absent column
 *   ?attended=1      only the people who actually walked in at the gate
 *
 * Members of teams that were checked in before per-person attendance existed have attended = NULL; they show as
 * "Not recorded" and are kept by ?attended=1 (nobody was marked absent).
 */
export async function GET(req: Request) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const onlyPresent = new URL(req.url).searchParams.get("attended") === "1";

  const rows = await q<Row>(
    `SELECT t.code AS team_code, t.name AS team_name, t.semester, (t.source_key LIKE 'onspot:%') AS onspot, t.checked_in_at,
            (SELECT count(*)::int FROM members x WHERE x.team_id=t.id) AS team_size,
            (SELECT count(*)::int FROM members x WHERE x.team_id=t.id AND x.attended) AS team_present,
            m.name AS member_name, m.email AS member_email, m.phone AS member_phone, m.is_leader, m.attended,
            l.name AS leader_name, l.email AS leader_email, l.phone AS leader_phone
     FROM teams t
     JOIN members m ON m.team_id=t.id
     JOIN members l ON l.team_id=t.id AND l.is_leader
     WHERE t.checked_in_at IS NOT NULL ${onlyPresent ? "AND m.attended IS NOT FALSE" : ""}
     ORDER BY t.checked_in_at, lower(t.name), m.is_leader DESC, lower(m.name)`,
  );

  const csv = Papa.unparse(
    rows.map((r) => ({
      team_code: r.team_code,
      team_name: safe(r.team_name),
      semester: safe(r.semester),
      registration: r.onspot ? "ON-SPOT" : "PRE-REGISTERED",
      team_checked_in_at_ist: istTime(r.checked_in_at),
      team_size: r.team_size,
      team_members_present: r.team_present,
      member_name: safe(r.member_name),
      member_email: safe(r.member_email),
      member_phone: safe(r.member_phone),
      role: r.is_leader ? "LEADER" : "MEMBER",
      attendance: r.attended === true ? "PRESENT" : r.attended === false ? "ABSENT" : "NOT RECORDED",
      team_leader_name: safe(r.leader_name),
      team_leader_email: safe(r.leader_email),
      team_leader_phone: safe(r.leader_phone),
    })),
    {
      columns: [
        "team_code", "team_name", "semester", "registration", "team_checked_in_at_ist", "team_size", "team_members_present",
        "member_name", "member_email", "member_phone", "role", "attendance",
        "team_leader_name", "team_leader_email", "team_leader_phone",
      ],
    },
  );
  return new NextResponse("﻿" + csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="client-hunt-${onlyPresent ? "attendees" : "checked-in-members"}.csv"`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
}
