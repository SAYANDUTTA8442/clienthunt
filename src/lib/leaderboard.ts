// Pure (no DB imports): final-standings logic, shared by the admin API, the CSV export and the tests.
import { TOTAL_MAX, CATEGORY_KEYS } from "./scoring";

export type ScoreRow = {
  team_id: string; code: string; name: string; semester: string | null;
  leader_name: string; leader_email: string; member_count: number; present_count: number; checked_in: boolean;
  demo: number | null; web: number | null; graphics: number | null; first_submitted_at: Date | string | null;
};

export type Standing = {
  /** 1-based competition rank ("1,2,2,4"): tied teams share a rank. null = not ranked yet (marks incomplete). */
  rank: number | null;
  tied: boolean;
  complete: boolean;
  teamId: string; code: string; name: string; semester: string | null;
  leaderName: string; leaderEmail: string; memberCount: number; presentCount: number; checkedIn: boolean;
  demo: number | null; web: number | null; graphics: number | null;
  /** Sum of the marks entered so far (0 when nothing is scored). */
  total: number;
  marked: number; // how many of the 3 categories have a mark
};

const ts = (d: Date | string | null) => (d ? new Date(d).getTime() : Infinity);

/**
 * Final standings. Only teams with ALL categories marked are ranked (a partial total would put a
 * half-judged team above a fully judged one by accident). Ties share a rank and are listed by earlier
 * first submission, then name - presentation order only, it never breaks a tie. Unfinished teams follow,
 * unranked, so the organiser can see exactly who is still missing marks.
 */
export function buildStandings(rows: ScoreRow[]): Standing[] {
  const list: Standing[] = rows.map((r) => {
    const marks = { demo: r.demo, web: r.web, graphics: r.graphics };
    const marked = CATEGORY_KEYS.filter((k) => marks[k.toLowerCase() as keyof typeof marks] !== null).length;
    return {
      rank: null, tied: false, complete: marked === CATEGORY_KEYS.length,
      teamId: r.team_id, code: r.code, name: r.name, semester: r.semester,
      leaderName: r.leader_name, leaderEmail: r.leader_email, memberCount: r.member_count, presentCount: r.present_count,
      checkedIn: r.checked_in, ...marks,
      total: (r.demo ?? 0) + (r.web ?? 0) + (r.graphics ?? 0), marked,
    };
  });
  const first = new Map(rows.map((r) => [r.team_id, ts(r.first_submitted_at)]));
  const byName = (a: Standing, b: Standing) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

  const done = list.filter((s) => s.complete).sort((a, b) =>
    b.total - a.total || (first.get(a.teamId)! - first.get(b.teamId)!) || byName(a, b));
  done.forEach((s, i) => {
    s.rank = i > 0 && s.total === done[i - 1].total ? done[i - 1].rank : i + 1;
  });
  for (const s of done) s.tied = done.filter((o) => o.total === s.total).length > 1;

  const pending = list.filter((s) => !s.complete).sort((a, b) => b.marked - a.marked || byName(a, b));
  return [...done, ...pending];
}

export { TOTAL_MAX };
