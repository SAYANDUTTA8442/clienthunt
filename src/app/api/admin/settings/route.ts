import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { logActivity, staffActor } from "@/lib/activity";
import { getBrief, getScreenOverride, getSchedule, setSetting } from "@/lib/settings";
import { isScreenOverride, parseProblemUrl, validateSchedule } from "@/lib/schedule";

export const dynamic = "force-dynamic";

const iso = (d: Date | null) => (d ? d.toISOString() : "");

/** Admins and the owner can LOOK at the schedule; only the owner can change it (`canEdit` tells the screen). */
export async function GET() {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const [brief, sch, screen] = await Promise.all([getBrief(), getSchedule(), getScreenOverride()]);
  return NextResponse.json({
    briefTitle: brief.title,
    problemUrl: brief.url,
    revealAt: iso(sch.reveal),
    opensAt: iso(sch.opens),
    closesAt: iso(sch.closes),
    screen,
    phase: sch.phase,
    now: sch.now.toISOString(),
    canEdit: me.role === "owner",
  });
}

/**
 * OWNER ONLY. Body fields are all optional; send only what changed:
 *   briefTitle, problemUrl, revealAt, opensAt, closesAt (ISO or ""), screen ("AUTO" | a phase)
 * Every change is written to the activity log with the old and the new value.
 */
export async function PUT(req: Request) {
  const me = await guard("manage_schedule");
  if (me instanceof NextResponse) return me;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const [brief, sch, screen] = await Promise.all([getBrief(), getSchedule(), getScreenOverride()]);

  // Validate everything first, then write, so a bad field never leaves a half-saved schedule.
  const times: Record<"revealAt" | "opensAt" | "closesAt", Date | null> = {
    revealAt: sch.reveal, opensAt: sch.opens, closesAt: sch.closes,
  };
  for (const field of ["revealAt", "opensAt", "closesAt"] as const) {
    if (typeof b[field] !== "string") continue;
    if (b[field] === "") { times[field] = null; continue; }
    const d = new Date(b[field]);
    if (Number.isNaN(d.getTime())) return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
    times[field] = d;
  }
  const order = validateSchedule(times.revealAt, times.opensAt, times.closesAt);
  if (order) return NextResponse.json({ error: order }, { status: 400 });

  let url: string | null = null;
  if (b.problemUrl !== undefined) {
    const p = parseProblemUrl(b.problemUrl);
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
    url = p.url;
  }
  if (b.screen !== undefined && !isScreenOverride(b.screen)) return NextResponse.json({ error: "Unknown screen" }, { status: 400 });

  const actor = staffActor(me);
  const keyOf = { revealAt: "problemStatementAt", opensAt: "submissionOpensAt", closesAt: "submissionClosesAt" } as const;
  const before = { revealAt: sch.reveal, opensAt: sch.opens, closesAt: sch.closes };
  const changedTimes: Record<string, { from: string | null; to: string | null }> = {};
  for (const field of ["revealAt", "opensAt", "closesAt"] as const) {
    if (typeof b[field] !== "string") continue;
    const from = before[field]?.toISOString() ?? null;
    const to = times[field]?.toISOString() ?? null;
    await setSetting(keyOf[field], to ?? "");
    if (from !== to) changedTimes[field] = { from, to };
  }
  if (Object.keys(changedTimes).length) await logActivity(actor, "SCHEDULE_CHANGED", changedTimes, req);

  if (url !== null) {
    await setSetting("problemStatementUrl", url);
    if (url !== brief.url) await logActivity(actor, "PROBLEM_URL_CHANGED", { from: brief.url || null, to: url || null }, req);
  }
  if (typeof b.briefTitle === "string") {
    const title = b.briefTitle.trim().slice(0, 200);
    await setSetting("briefTitle", title);
    if (title !== brief.title) await logActivity(actor, "SETTINGS_CHANGED", { briefTitle: { from: brief.title, to: title } }, req);
  }
  if (b.screen !== undefined) {
    await setSetting("screenOverride", b.screen);
    if (b.screen !== screen) await logActivity(actor, "SCREEN_CHANGED", { from: screen, to: b.screen }, req);
  }
  return NextResponse.json({ ok: true });
}
