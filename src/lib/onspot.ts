import { randomUUID } from "node:crypto";
import { isUniqueViolation, tx } from "./db";
import { genQrToken, genTeamCode } from "./codes";
import type { MemberInput } from "./teamdata";

export type OnspotResult =
  | { ok: true; team: { id: string; code: string; name: string } }
  | { ok: false; status: number; error: string };

/**
 * Registers a team that walked in without having registered online. The team is created ALREADY CHECKED IN
 * (everyone present), so it needs no QR and no gate scan. A credentials mail job is queued for the leader as usual
 * so the team can log in again later; the caller starts a session so they can get on with it right away.
 * Everything happens in one transaction, so a half-registered team can never exist.
 */
export async function registerOnspot(name: string, semester: string | null, members: MemberInput[]): Promise<OnspotResult> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await tx(async (c): Promise<OnspotResult> => {
        // Serialise concurrent registrations so two people can't claim the same name / e-mail in the same instant.
        await c.query("SELECT pg_advisory_xact_lock(hashtext('onspot-register'))");
        const dupName = await c.query("SELECT 1 FROM teams WHERE lower(name)=lower($1) LIMIT 1", [name]);
        if (dupName.rowCount) return { ok: false, status: 409, error: "A team with this name already exists. Pick a different name." };
        const dupMail = await c.query("SELECT 1 FROM members WHERE email = ANY($1::text[]) LIMIT 1", [members.map((m) => m.email)]);
        // Deliberately does not say WHICH email, so this form can't be used to find out who is registered.
        if (dupMail.rowCount)
          return { ok: false, status: 409, error: "One of these emails is already registered with a team. If you registered online, please check in at the desk instead." };

        const t = (await c.query<{ id: string; code: string; name: string }>(
          `INSERT INTO teams(code, name, semester, qr_token, source_key, checked_in_at)
           VALUES($1,$2,$3,$4,$5, now()) RETURNING id, code, name`,
          [genTeamCode(), name, semester, genQrToken(), `onspot:${randomUUID()}`],
        )).rows[0];
        for (const m of members)
          await c.query(
            "INSERT INTO members(team_id,name,email,phone,is_leader,attended) VALUES($1,$2,$3,$4,$5,true)",
            [t.id, m.name, m.email, m.phone || null, m.isLeader],
          );
        await c.query("INSERT INTO mail_jobs(team_id,type) VALUES($1,'CREDENTIALS') ON CONFLICT DO NOTHING", [t.id]);
        return { ok: true, team: t };
      });
    } catch (e) {
      if (isUniqueViolation(e) && /teams_code_key|qr_token/.test(String((e as Error).message))) continue; // rare code collision: try again
      throw e;
    }
  }
  throw new Error("Could not allocate a unique team code");
}
