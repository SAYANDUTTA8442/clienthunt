import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { getBaseUrl } from "@/lib/baseurl";
import { checkIn, lookupTeam } from "@/lib/checkin";
import { logActivity, staffActor } from "@/lib/activity";

/**
 * Two-step gate check-in.
 *   { token, action: "lookup" }            -> the team's members (nothing changes)
 *   { token, present: ["<memberId>", ...] } -> check in with only those members present
 *   { token }                               -> check in with everyone present (old behaviour / USB scanner)
 */
export async function POST(req: Request) {
  const me = await guard("checkin");
  if (me instanceof NextResponse) return me;
  await getBaseUrl({ remember: true }); // lets the login email link to the address the venue is really using
  const body = await req.json().catch(() => null);
  const token = String(body?.token ?? "");
  const who = staffActor(me);

  if (body?.action === "lookup") {
    const r = await lookupTeam(token);
    if (!r.ok && r.reason === "ALREADY_USED")
      await logActivity(who, "CHECKIN_ALREADY_USED", { team: r.team.name, code: r.team.code, firstCheckIn: r.at }, req);
    else if (!r.ok) await logActivity(who, "CHECKIN_INVALID", { tokenHint: token.trim().slice(0, 6) }, req);
    return NextResponse.json(r);
  }

  let present: string[] | undefined;
  if (body && "present" in body) {
    const p = body.present;
    if (!Array.isArray(p) || p.length > 100 || p.some((x: unknown) => typeof x !== "string"))
      return NextResponse.json({ ok: false, reason: "BAD_SELECTION" }, { status: 400 });
    present = p as string[];
  }

  const result = await checkIn(token, present);
  if (result.ok)
    await logActivity(who, "CHECKIN_OK", {
      team: result.team.name, code: result.team.code,
      present: result.present, registered: result.registered, absent: result.absent,
    }, req);
  else if (result.reason === "ALREADY_USED")
    await logActivity(who, "CHECKIN_ALREADY_USED", { team: result.team.name, code: result.team.code, firstCheckIn: result.at }, req);
  else if (result.reason === "INVALID") await logActivity(who, "CHECKIN_INVALID", { tokenHint: token.trim().slice(0, 6) }, req);
  return NextResponse.json(result, { status: result.ok || result.reason === "INVALID" || result.reason === "ALREADY_USED" ? 200 : 400 });
}
