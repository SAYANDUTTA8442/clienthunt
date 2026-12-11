// npm run loadtest:seed -- --yes [--teams=200]     creates synthetic, checked-in test teams (code ZL-0001...)
// npm run loadtest:cleanup -- --yes                removes them again (their submissions, logos, log lines, counters)
// Test teams are clearly named "ZZLOAD ..." and are the ONLY rows these commands touch. Run them against a STAGING
// database. Never leave test teams in the event database: they would appear on the projector leaderboard.
import bcrypt from "bcryptjs";
import { pool, q, useScriptConnection } from "../src/lib/db";
import { genQrToken } from "../src/lib/codes";
import { storageDriver, supabaseStoreFromEnv, LocalLogoStore } from "../src/lib/storage";

export const LOAD_PASSWORD = process.env.LOAD_PASSWORD || "LoadTest-Pass-2026";
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];

async function main() {
  useScriptConnection();
  const host = (process.env.DATABASE_URL_SESSION || process.env.DATABASE_URL || "").replace(/^.*@/, "").replace(/\/.*$/, "");
  if (!process.argv.includes("--yes")) {
    console.error(`This writes synthetic teams to the database at ${host || "(unset)"}.\nRe-run with --yes if that is your STAGING database.`);
    process.exit(2);
  }

  if (process.argv.includes("--cleanup")) {
    const logos = await q<{ logo_path: string }>("SELECT s.logo_path FROM submissions s JOIN teams t ON t.id=s.team_id WHERE t.source_key LIKE 'zzload-%' AND s.logo_path IS NOT NULL");
    const store = storageDriver() === "supabase" ? supabaseStoreFromEnv() : new LocalLogoStore();
    for (const l of logos) await store.remove(l.logo_path).catch(() => {});
    const t = await q("DELETE FROM teams WHERE source_key LIKE 'zzload-%' RETURNING 1");
    const a = await q("DELETE FROM activity_log WHERE actor_name LIKE 'ZL-%' OR (detail->>'code') LIKE 'ZL-%' RETURNING 1");
    await q("DELETE FROM rate_limits WHERE key LIKE '%ZL-%'");
    console.log(`Removed ${t.length} test teams, ${logos.length} logo file(s), ${a.length} activity line(s).`);
    await pool().end();
    return;
  }

  const n = Math.min(1000, Math.max(1, Number(arg("teams")) || 200));
  const hash = await bcrypt.hash(LOAD_PASSWORD, 10);
  let created = 0;
  for (let i = 1; i <= n; i++) {
    const code = `ZL-${String(i).padStart(4, "0")}`;
    const rows = await q<{ id: string }>(
      `INSERT INTO teams(code, name, qr_token, source_key, checked_in_at, password_hash, password_set_at)
       VALUES ($1, $2, $3, $4, now(), $5, now()) ON CONFLICT (source_key) DO NOTHING RETURNING id`,
      [code, `ZZLOAD Team ${i}`, genQrToken(), `zzload-${i}`, hash],
    );
    if (rows[0]) {
      await q("INSERT INTO members(team_id,name,email,is_leader) VALUES ($1,$2,$3,true)", [rows[0].id, `Load Leader ${i}`, `zzload-${i}@load.test`]);
      created++;
    }
  }
  console.log(`Test teams ready: ${created} created, ${n - created} already existed.`);
  console.log(`Login for team i:  code ZL-000i, email zzload-i@load.test, password "${LOAD_PASSWORD}"`);
  await pool().end();
}
main().catch((e) => { console.error("loadtest seed failed:", e.message); process.exit(1); });
