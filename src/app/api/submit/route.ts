import path from "node:path";
import { NextResponse } from "next/server";
import { getTeam } from "@/lib/auth";
import { logActivity, teamActor } from "@/lib/activity";
import { q, q1 } from "@/lib/db";
import { getWindow } from "@/lib/settings";
import { limited } from "@/lib/ratelimit";
import { logoStore } from "@/lib/storage";
import { errorFields, logger } from "@/lib/log";
import {
  MAX_LOGO_BYTES,
  SubmitError,
  checkDriveImage,
  checkProjectUrl,
  classifyProjectUrl,
  parseDriveFileId,
  sniffImage,
} from "@/lib/submission";

export const dynamic = "force-dynamic";
export const maxDuration = 30; // the project-link and Drive checks call out to other sites

type Existing = { logo_mode: string; logo_path: string | null } | null;

export async function POST(req: Request) {
  const team = await getTeam();
  if (!team) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  // The server clock decides - the browser countdown is cosmetic.
  const win = await getWindow();
  if (win.state === "NOT_OPEN") {
    await logActivity(teamActor(team), "SUBMISSION_REJECTED", { reason: "window not open yet" }, req);
    return NextResponse.json({ error: "Submissions are not open yet.", state: win.state }, { status: 403 });
  }
  if (win.state === "CLOSED") {
    await logActivity(teamActor(team), "SUBMISSION_REJECTED", { reason: "portal closed" }, req);
    return NextResponse.json({ error: "Submissions are closed.", state: win.state }, { status: 403 });
  }

  if (await limited(`submit:${team.id}`, 15, 10 * 60_000))
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  let newFile: string | null = null; // file we wrote in this request (cleaned up on failure)
  try {
    const link = classifyProjectUrl(String(form.get("projectUrl") ?? ""));
    const mode = form.get("logoMode") === "DRIVE" ? "DRIVE" : "UPLOAD";
    const existing = await q1<NonNullable<Existing>>(
      "SELECT logo_mode, logo_path FROM submissions WHERE team_id=$1",
      [team.id],
    );

    const projectCheck = await checkProjectUrl(link);

    let logoPath: string | null = null;
    let driveUrl: string | null = null;
    let logoCheck: "VERIFIED" | "UNVERIFIED" = "VERIFIED";

    if (mode === "UPLOAD") {
      const f = form.get("logoFile");
      if (f instanceof File && f.size > 0) {
        if (f.size > MAX_LOGO_BYTES) throw new SubmitError("Logo is larger than 4 MB.");
        const buf = Buffer.from(await f.arrayBuffer());
        const kind = sniffImage(buf);
        if (!kind) throw new SubmitError("Logo must be a PNG, JPG, GIF or WebP image.");
        const name = `${team.code}-${Date.now()}.${kind.ext}`;
        await logoStore().put(name, buf, kind.mime);
        newFile = name;
        logoPath = name;
      } else if (existing?.logo_mode === "UPLOAD" && existing.logo_path) {
        logoPath = existing.logo_path; // re-submitting without changing the logo
      } else {
        throw new SubmitError("Choose a logo image to upload.");
      }
    } else {
      driveUrl = String(form.get("driveUrl") ?? "").trim();
      await checkDriveImage(parseDriveFileId(driveUrl));
    }

    await q(
      `INSERT INTO submissions(team_id, project_url, project_kind, project_check, logo_mode, logo_path, logo_drive_url, logo_check)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (team_id) DO UPDATE SET
         project_url=EXCLUDED.project_url, project_kind=EXCLUDED.project_kind, project_check=EXCLUDED.project_check,
         logo_mode=EXCLUDED.logo_mode, logo_path=EXCLUDED.logo_path, logo_drive_url=EXCLUDED.logo_drive_url,
         logo_check=EXCLUDED.logo_check, updated_at=now()`,
      [team.id, link.url, link.kind, projectCheck, mode, logoPath, driveUrl, logoCheck],
    );

    if (existing?.logo_path && existing.logo_path !== logoPath) {
      // Old logo is no longer referenced. Failing to delete it is harmless, so it never fails the submission.
      await logoStore().remove(path.basename(existing.logo_path)).catch((e) => logger.warn("old logo not removed", { team: team.code, ...errorFields(e) }));
    }
    await logActivity(teamActor(team), "SUBMISSION_SAVED", {
      resubmission: !!existing, projectUrl: link.url, projectKind: link.kind, projectCheck, logoMode: mode,
    }, req);
    return NextResponse.json({ ok: true, projectCheck });
  } catch (e) {
    if (newFile) await logoStore().remove(newFile).catch(() => {});
    if (e instanceof SubmitError) {
      await logActivity(teamActor(team), "SUBMISSION_REJECTED", { reason: e.message }, req);
      return NextResponse.json({ error: e.message }, { status: 422 });
    }
    logger.error("submit failed", { team: team.code, ...errorFields(e) });
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
