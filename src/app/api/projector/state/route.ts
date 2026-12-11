import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q, q1 } from "@/lib/db";
import { getBaseUrl } from "@/lib/baseurl";
import { qrSvg } from "@/lib/qr";
import { logActivity } from "@/lib/activity";
import { getEvent, recordPhase } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;

  const portalUrl = `${await getBaseUrl({ remember: true })}/submit`;
  const [ev, counts, svg, board] = await Promise.all([
    getEvent(), // all event settings in one query
    q1<{ total: number; checked_in: number; submitted: number }>(
      `SELECT count(*)::int AS total, count(checked_in_at)::int AS checked_in,
              (SELECT count(*)::int FROM submissions) AS submitted FROM teams`,
    ),
    qrSvg(portalUrl),
    // Checked-in teams only. Earliest FIRST submission first (re-submitting never changes a rank);
    // teams that haven't submitted sit below, alphabetically.
    q<{ name: string; submitted_at: Date | null }>(
      `SELECT t.name, s.created_at AS submitted_at
       FROM teams t LEFT JOIN submissions s ON s.team_id=t.id
       WHERE t.checked_in_at IS NOT NULL
       ORDER BY s.created_at NULLS LAST, lower(t.name)`,
    ),
  ]);

  const { window: win, schedule: sch, brief, screen } = ev;
  // The QR for the problem statement points straight at the owner's PDF link.
  const problemQr = brief.url ? await qrSvg(brief.url) : null;

  // Log the moment the clock moves the event into a new phase (once, even with several screens polling).
  const changed = await recordPhase(sch.phase, { prev: ev.lastPhase });
  if (changed) await logActivity({ type: "SYSTEM", name: "clock" }, "PHASE_CHANGED", { from: changed.from, to: sch.phase });

  return NextResponse.json({
    phase: sch.phase,
    screen, // "AUTO" or the phase the owner pinned
    briefTitle: brief.title,
    problemUrl: brief.url || null,
    problemQrSvg: problemQr,
    portalUrl,
    qrSvg: svg,
    now: win.now.toISOString(),
    revealAt: sch.reveal?.toISOString() ?? null,
    opensAt: win.opens?.toISOString() ?? null,
    closesAt: win.closes?.toISOString() ?? null,
    counts,
    leaderboard: board.map((b) => ({ name: b.name, submittedAt: b.submitted_at?.toISOString() ?? null })),
  });
}
