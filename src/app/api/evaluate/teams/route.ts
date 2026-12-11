import { NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { q } from "@/lib/db";
import { can, scorePerm } from "@/lib/permissions";
import { CATEGORIES, CATEGORY_KEYS, TOTAL_MAX, type Category } from "@/lib/scoring";

export const dynamic = "force-dynamic";

type Row = {
  id: string; code: string; name: string; member_count: number;
  project_url: string | null; project_kind: string | null; project_check: string | null;
  logo_mode: string | null; logo_drive_url: string | null; has_logo_upload: boolean; submitted_at: Date | null;
  demo: number | null; web: number | null; graphics: number | null;
  demo_by: string | null; web_by: string | null; graphics_by: string | null;
};

/**
 * One list for every evaluator, but each role only receives what it is allowed to see:
 *  - the project link only if it may view projects, the logo only if it may view logos
 *  - scores: blind scoring - an evaluator gets only the category it scores; admin/owner get all three + total
 */
export async function GET() {
  const me = await guard("evaluate");
  if (me instanceof NextResponse) return me;
  const role = me.role;

  const rows = await q<Row>(
    `SELECT t.id, t.code, t.name,
            (SELECT count(*)::int FROM members m WHERE m.team_id=t.id) AS member_count,
            s.project_url, s.project_kind, s.project_check, s.logo_mode, s.logo_drive_url,
            (s.logo_mode = 'UPLOAD' AND s.logo_path IS NOT NULL) AS has_logo_upload,
            s.created_at AS submitted_at,
            sc.demo, sc.web, sc.graphics, sc.demo_by, sc.web_by, sc.graphics_by
     FROM teams t
     LEFT JOIN submissions s ON s.team_id = t.id
     LEFT JOIN LATERAL (
       SELECT max(marks) FILTER (WHERE category='DEMO')::float8     AS demo,
              max(marks) FILTER (WHERE category='WEB')::float8      AS web,
              max(marks) FILTER (WHERE category='GRAPHICS')::float8 AS graphics,
              max(scored_by_name) FILTER (WHERE category='DEMO')     AS demo_by,
              max(scored_by_name) FILTER (WHERE category='WEB')      AS web_by,
              max(scored_by_name) FILTER (WHERE category='GRAPHICS') AS graphics_by
       FROM scores WHERE team_id = t.id) sc ON true
     WHERE t.checked_in_at IS NOT NULL
     ORDER BY s.created_at NULLS LAST, t.name`,
  );

  const seeAll = can(role, "see_all_scores");
  const mayScore = Object.fromEntries(CATEGORY_KEYS.map((c) => [c, can(role, scorePerm(c))])) as Record<Category, boolean>;
  const lower = (c: Category) => c.toLowerCase() as "demo" | "web" | "graphics";

  const teams = rows.map((r) => {
    const scores: Partial<Record<Category, number | null>> = {};
    const by: Partial<Record<Category, string | null>> = {};
    for (const c of CATEGORY_KEYS) {
      if (seeAll || mayScore[c]) {
        scores[c] = r[lower(c)];
        if (seeAll) by[c] = r[`${lower(c)}_by` as "demo_by" | "web_by" | "graphics_by"];
      }
    }
    const total = seeAll ? CATEGORY_KEYS.reduce((t, c) => t + (r[lower(c)] ?? 0), 0) : null;
    return {
      id: r.id, code: r.code, name: r.name, member_count: r.member_count, submitted_at: r.submitted_at,
      project_url: can(role, "view_project") ? r.project_url : null,
      project_kind: can(role, "view_project") ? r.project_kind : null,
      project_check: can(role, "view_project") ? r.project_check : null,
      logo_mode: can(role, "view_logo") ? r.logo_mode : null,
      logo_drive_url: can(role, "view_logo") ? r.logo_drive_url : null,
      has_logo_upload: can(role, "view_logo") ? r.has_logo_upload : false,
      scores, by, total,
    };
  });

  return NextResponse.json({
    me: { id: me.id, name: me.name, role },
    categories: CATEGORY_KEYS.map((c) => ({ key: c, ...CATEGORIES[c], canScore: mayScore[c], visible: seeAll || mayScore[c] })),
    totalMax: TOTAL_MAX,
    seeAll,
    canViewProject: can(role, "view_project"),
    canViewLogo: can(role, "view_logo"),
    teams,
  });
}
