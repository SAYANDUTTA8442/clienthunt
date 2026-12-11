import { isUniqueViolation, q1, tx } from "./db";
import { genQrToken, genTeamCode } from "./codes";
import type { ParsedTeam } from "./csv";

export type ImportSummary = {
  dryRun: boolean;
  created: number;
  alreadyImported: number;
  failed: { teamName: string; message: string }[];
};

async function insertTeam(t: ParsedTeam): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await tx(async (c) => {
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO teams(code, name, semester, qr_token, source_key)
           VALUES($1,$2,$3,$4,$5) RETURNING id`,
          [genTeamCode(), t.teamName, t.semester || null, genQrToken(), t.sourceKey],
        );
        const teamId = rows[0].id;
        const people = [{ ...t.leader, isLeader: true }, ...t.others.map((m) => ({ ...m, isLeader: false }))];
        for (const p of people) {
          await c.query(
            "INSERT INTO members(team_id,name,email,phone,is_leader) VALUES($1,$2,$3,$4,$5)",
            [teamId, p.name, p.email, p.phone || null, p.isLeader],
          );
        }
        await c.query("INSERT INTO mail_jobs(team_id,type) VALUES($1,'QR') ON CONFLICT DO NOTHING", [teamId]);
      });
      return;
    } catch (e) {
      // Only a team-code collision is worth retrying; a source_key clash means already imported.
      if (isUniqueViolation(e) && /teams_code_key/.test(String((e as Error).message))) continue;
      throw e;
    }
  }
  throw new Error("Could not allocate a unique team code");
}

/** Idempotent: re-uploading the same CSV never duplicates teams or re-mails existing ones. */
export async function importTeams(teams: ParsedTeam[], dryRun: boolean): Promise<ImportSummary> {
  const summary: ImportSummary = { dryRun, created: 0, alreadyImported: 0, failed: [] };
  for (const t of teams) {
    const exists = await q1("SELECT 1 FROM teams WHERE source_key=$1", [t.sourceKey]);
    if (exists) {
      summary.alreadyImported++;
      continue;
    }
    if (dryRun) {
      summary.created++;
      continue;
    }
    try {
      await insertTeam(t);
      summary.created++;
    } catch (e) {
      if (isUniqueViolation(e)) summary.alreadyImported++;
      else summary.failed.push({ teamName: t.teamName, message: (e as Error).message });
    }
  }
  return summary;
}
