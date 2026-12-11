import path from "node:path";
import { NextResponse } from "next/server";
import { getStaff, getTeam } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { q1 } from "@/lib/db";
import { isUuid } from "@/lib/ids";
import { errorFields, logger } from "@/lib/log";
import { MIME_BY_EXT, logoStore, safeLogoName } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await ctx.params;
  const staff = await getStaff();
  const privileged = can(staff?.role, "view_logo"); // owner, admin and graphics evaluators
  const team = privileged ? null : await getTeam();
  if (!privileged && team?.id !== teamId) return new NextResponse("Forbidden", { status: 403 });
  if (!isUuid(teamId)) return new NextResponse("Not found", { status: 404 }); // privileged callers only get here with a bad id

  const s = await q1<{ logo_path: string | null }>(
    "SELECT logo_path FROM submissions WHERE team_id=$1 AND logo_mode='UPLOAD'",
    [teamId],
  );
  if (!s?.logo_path) return new NextResponse("Not found", { status: 404 });

  const file = safeLogoName(s.logo_path); // never trust a stored path blindly
  const mime = file ? MIME_BY_EXT[path.extname(file).slice(1)] : undefined;
  if (!file || !mime) return new NextResponse("Not found", { status: 404 });

  // Object names are unique per upload, so the name is a perfect ETag: an evaluator flipping between logos
  // re-downloads nothing, and the storage service isn't even called.
  const etag = `"${file}"`;
  const headers = {
    "content-type": mime,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-cache", // private: never stored by a shared cache; no-cache: always revalidate (cheap, see ETag)
    "content-disposition": "inline",
    etag,
  };
  if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });

  try {
    const data = await logoStore().get(file);
    if (!data) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(data), { headers: { ...headers, "content-length": String(data.length) } });
  } catch (e) {
    logger.error("logo fetch failed", { teamId, file, ...errorFields(e) });
    return new NextResponse("Logo storage is unavailable. Try again.", { status: 502 });
  }
}
