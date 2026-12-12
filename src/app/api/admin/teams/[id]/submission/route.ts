import path from "node:path";
import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { logActivity, staffActor } from "@/lib/activity";
import { q, q1 } from "@/lib/db";
import { isUuid } from "@/lib/ids";
import { logoStore } from "@/lib/storage";
import { sniffImage } from "@/lib/submission";
import { ADMIN_MAX_IMAGE_BYTES, parseAdminLink, parseAdminTime } from "@/lib/adminsubmission";
import { errorFields, logger } from "@/lib/log";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
type Sub = {
  project_url: string | null; project_kind: string | null; project_check: string | null;
  logo_mode: string | null; logo_path: string | null; logo_drive_url: string | null;
  created_at: Date; updated_at: Date;
};
const SUB_SQL = "SELECT project_url, project_kind, project_check, logo_mode, logo_path, logo_drive_url, created_at, updated_at FROM submissions WHERE team_id=$1";

const summary = (s: Sub | null) =>
  s && {
    project_url: s.project_url, project_kind: s.project_kind, logo_mode: s.logo_mode, logo_drive_url: s.logo_drive_url,
    has_upload: s.logo_mode === "UPLOAD" && !!s.logo_path, created_at: s.created_at.toISOString(), updated_at: s.updated_at.toISOString(),
  };

/** The team's current submission (or null), so the admin screen can show what is already there. */
export async function GET(_req: Request, ctx: Ctx) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const team = await q1<{ code: string; name: string }>("SELECT code, name FROM teams WHERE id=$1", [id]);
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  return NextResponse.json({ team, submission: summary(await q1<Sub>(SUB_SQL, [id])) });
}

/**
 * ADMIN / OWNER. Adds or updates a team's submission with none of the restrictions teams face
 * (no open/closed window, no rate limit, no live-link check, any http(s) link, any image link).
 * multipart/form-data, every field optional but at least one change is needed:
 *   projectUrl   any http(s) URL (a link-only entry is fine)
 *   logoFile     PNG / JPG / GIF / WebP image (checked by content, up to 8 MB)      } an image-only entry is fine
 *   driveUrl     alternatively a link to the image (Drive or any http(s) URL)       } (the file wins if both are sent)
 *   submittedAt  ISO time. Empty = now. For an existing submission, setting it replaces BOTH the first-submitted time
 *                (which decides leaderboard order) and the last-updated time; leaving it empty keeps the first-submitted
 *                time and stamps "last updated" with now.
 * Fields left out keep their current value.
 */
export async function PUT(req: Request, ctx: Ctx) {
  const me = await guard("event_admin");
  if (me instanceof NextResponse) return me;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const team = await q1<{ code: string; name: string }>("SELECT code, name FROM teams WHERE id=$1", [id]);
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const bad = (error: string) => NextResponse.json({ error }, { status: 422 });
  const urlRaw = String(form.get("projectUrl") ?? "").trim();
  const link = urlRaw ? parseAdminLink(urlRaw, "Project link") : null;
  if (link && !link.ok) return bad(link.error);
  const when = parseAdminTime(form.get("submittedAt"));
  if (!when.ok) return bad(when.error);
  const file = form.get("logoFile");
  const hasFile = file instanceof File && file.size > 0;
  const driveRaw = String(form.get("driveUrl") ?? "").trim();
  const imgLink = !hasFile && driveRaw ? parseAdminLink(driveRaw, "Image link") : null;
  if (imgLink && !imgLink.ok) return bad(imgLink.error);

  const existing = await q1<Sub>(SUB_SQL, [id]);
  const changesContent = !!link || hasFile || !!imgLink;
  if (!existing && !changesContent) return bad("Enter a project link, an image, or both.");
  if (existing && !changesContent && !when.value) return bad("Nothing to change.");

  let newFile: string | null = null;
  try {
    let logoPath: string | null = null;
    if (hasFile) {
      if (file.size > ADMIN_MAX_IMAGE_BYTES) return bad("Image is larger than 8 MB.");
      const buf = Buffer.from(await file.arrayBuffer());
      const kind = sniffImage(buf);
      if (!kind) return bad("The image must be a PNG, JPG, GIF or WebP file.");
      newFile = logoPath = `${team.code}-${Date.now()}.${kind.ext}`;
      await logoStore().put(logoPath, buf, kind.mime);
    }
    const logoChanged = hasFile || !!imgLink;
    const row = (await q<Sub>(
      `INSERT INTO submissions(team_id, project_url, project_kind, project_check, logo_mode, logo_path, logo_drive_url, logo_check, created_at, updated_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9::timestamptz, now()), COALESCE($9::timestamptz, now()))
       ON CONFLICT (team_id) DO UPDATE SET
         project_url    = CASE WHEN $10::boolean THEN EXCLUDED.project_url    ELSE submissions.project_url    END,
         project_kind   = CASE WHEN $10::boolean THEN EXCLUDED.project_kind   ELSE submissions.project_kind   END,
         project_check  = CASE WHEN $10::boolean THEN EXCLUDED.project_check  ELSE submissions.project_check  END,
         logo_mode      = CASE WHEN $11::boolean THEN EXCLUDED.logo_mode      ELSE submissions.logo_mode      END,
         logo_path      = CASE WHEN $11::boolean THEN EXCLUDED.logo_path      ELSE submissions.logo_path      END,
         logo_drive_url = CASE WHEN $11::boolean THEN EXCLUDED.logo_drive_url ELSE submissions.logo_drive_url END,
         logo_check     = CASE WHEN $11::boolean THEN EXCLUDED.logo_check     ELSE submissions.logo_check     END,
         created_at     = CASE WHEN $9::timestamptz IS NOT NULL THEN $9::timestamptz ELSE submissions.created_at END,
         updated_at     = COALESCE($9::timestamptz, now())
       RETURNING project_url, project_kind, project_check, logo_mode, logo_path, logo_drive_url, created_at, updated_at`,
      [
        id,
        link?.ok ? link.value.url : null, link?.ok ? link.value.kind : null, link ? "VERIFIED" : null, // an admin vouches for what they enter
        hasFile ? "UPLOAD" : imgLink ? "DRIVE" : null, logoPath, imgLink?.ok ? imgLink.value.url : null, logoChanged ? "VERIFIED" : null,
        when.value, !!link, logoChanged,
      ],
    ))[0];

    if (logoChanged && existing?.logo_path && existing.logo_path !== row.logo_path)
      await logoStore().remove(path.basename(existing.logo_path)).catch((e) => logger.warn("old logo not removed", { team: team.code, ...errorFields(e) }));

    await logActivity(staffActor(me), "SUBMISSION_SAVED", {
      byAdmin: true, team: team.code, resubmission: !!existing,
      projectUrl: link?.ok ? link.value.url : undefined, logoMode: logoChanged ? (hasFile ? "UPLOAD" : "DRIVE") : undefined,
      timeOverride: when.value ? { from: existing?.created_at.toISOString() ?? null, to: when.value.toISOString() } : undefined,
    }, req);
    return NextResponse.json({ ok: true, submission: summary(row) });
  } catch (e) {
    if (newFile) await logoStore().remove(newFile).catch(() => {});
    logger.error("admin submission failed", { team: team.code, ...errorFields(e) });
    return NextResponse.json({ error: "Could not save the submission." }, { status: 500 });
  }
}
