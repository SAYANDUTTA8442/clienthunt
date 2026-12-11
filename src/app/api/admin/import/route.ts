import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { parseRegistrations } from "@/lib/csv";
import { importTeams } from "@/lib/importer";
import { logActivity, staffActor } from "@/lib/activity";

export const maxDuration = 60; // ~200 teams are inserted one by one

export async function POST(req: Request) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const dryRun = form?.get("dryRun") === "true";
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a CSV file." }, { status: 400 });
  if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: "CSV is too large (5 MB max)." }, { status: 400 });

  const parsed = parseRegistrations(await file.text());
  if (parsed.teams.length === 0)
    return NextResponse.json({ error: "No valid rows found.", errors: parsed.errors }, { status: 400 });

  const summary = await importTeams(parsed.teams, dryRun);
  await logActivity(staffActor(me), "IMPORT_CSV", {
    file: file.name.slice(0, 100), dryRun, rows: parsed.teams.length, created: summary.created,
    alreadyImported: summary.alreadyImported, failed: summary.failed.length, skippedRows: parsed.errors.length,
  }, req);
  return NextResponse.json({
    ...summary,
    rowsRead: parsed.teams.length,
    rowErrors: parsed.errors,
    warnings: parsed.warnings,
  });
}
