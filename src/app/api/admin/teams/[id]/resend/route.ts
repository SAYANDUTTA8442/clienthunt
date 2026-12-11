import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q, q1 } from "@/lib/db";
import { logActivity, staffActor } from "@/lib/activity";
import { isUuid } from "@/lib/ids";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  const type = body?.type === "CREDENTIALS" ? "CREDENTIALS" : "QR";

  const team = await q1<{ checked_in_at: Date | null; name: string; code: string }>("SELECT checked_in_at, name, code FROM teams WHERE id=$1", [id]);
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });

  if (type === "QR" && team.checked_in_at)
    return NextResponse.json({ error: "Team already checked in - the QR is used up." }, { status: 409 });
  if (type === "CREDENTIALS" && !team.checked_in_at)
    return NextResponse.json({ error: "Team hasn't checked in yet." }, { status: 409 });

  // The unique index allows one unfinished job per team and type, so a double-click can't queue two mails.
  const queued = await q("INSERT INTO mail_jobs(team_id,type) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id", [id, type]);
  if (queued.length === 0)
    return NextResponse.json({ ok: true, note: "Already queued - it will be sent within seconds (not queued twice)." });
  await logActivity(staffActor(me), "MAIL_RESEND", { team: team.name, code: team.code, type }, req);
  return NextResponse.json({
    ok: true,
    note:
      type === "CREDENTIALS"
        ? "Queued. A NEW password will be generated; the old one stops working once the mail is sent."
        : "Queued. The worker will send it within seconds.",
  });
}
