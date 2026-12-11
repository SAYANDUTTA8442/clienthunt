import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q } from "@/lib/db";
import { ACTIONS } from "@/lib/activity";
import Papa from "papaparse";

// Spreadsheet apps execute cells starting with = + - @ ; neutralise user-supplied text (team names, usernames...).
const safe = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export const dynamic = "force-dynamic";

type Row = {
  id: string; at: Date; actor_type: string; actor_id: string | null; actor_name: string | null;
  action: string; detail: Record<string, unknown>; ip: string | null;
};

/**
 * Activity log, newest first. Admins and the owner can read it; nobody can edit it.
 *   ?actor=STAFF|TEAM|SYSTEM|ANON   ?action=<ACTION>   ?search=text   ?limit=1..1000   ?format=csv
 */
export async function GET(req: Request) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;

  const u = new URL(req.url);
  const actor = u.searchParams.get("actor");
  const action = u.searchParams.get("action");
  const search = (u.searchParams.get("search") ?? "").trim().slice(0, 100);
  const csv = u.searchParams.get("format") === "csv";
  const limit = csv ? 50000 : Math.min(1000, Math.max(1, Number(u.searchParams.get("limit")) || 200));

  const where: string[] = [];
  const vals: unknown[] = [];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (actor && ["STAFF", "TEAM", "SYSTEM", "ANON"].includes(actor)) add("actor_type = ?", actor);
  if (action && (ACTIONS as readonly string[]).includes(action)) add("action = ?", action);
  if (search) add("(coalesce(actor_name,'') || ' ' || action || ' ' || detail::text) ILIKE ?", `%${search.replace(/[\\%_]/g, "\\$&")}%`);

  const rows = await q<Row>(
    `SELECT id::text, at, actor_type, actor_id, actor_name, action, detail, ip FROM activity_log
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ${limit}`,
    vals,
  );

  if (csv) {
    const body = Papa.unparse(
      rows.map((r) => ({
        time_ist: r.at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }),
        actor_type: r.actor_type,
        actor: safe(r.actor_name),
        action: r.action,
        detail: safe(JSON.stringify(r.detail)),
        ip: safe(r.ip),
      })),
      { columns: ["time_ist", "actor_type", "actor", "action", "detail", "ip"] },
    );
    return new NextResponse(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="client-hunt-activity-log.csv"',
        "x-content-type-options": "nosniff",
      },
    });
  }
  return NextResponse.json({
    actions: ACTIONS,
    rows: rows.map((r) => ({
      id: r.id, at: r.at.toISOString(), actorType: r.actor_type, actor: r.actor_name, action: r.action, detail: r.detail, ip: r.ip,
    })),
  });
}
