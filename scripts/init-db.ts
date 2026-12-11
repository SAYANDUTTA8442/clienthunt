import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pool, q1, useScriptConnection } from "../src/lib/db";
import { seedOwner } from "../src/lib/users";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Postgres refuses connections for a few seconds after `docker compose up`, so wait for it. */
async function waitForDb(seconds = 40) {
  const t0 = Date.now();
  for (let attempt = 1; ; attempt++) {
    try {
      await pool().query("SELECT 1");
      return;
    } catch (e) {
      const err = e as { code?: string; message: string };
      // These mean "not up yet". Anything else (wrong password, unknown database) will not fix itself.
      const transient = err.code === "ECONNREFUSED" || err.code === "57P03" || err.code === "ECONNRESET" || err.code === "ETIMEDOUT";
      if (!transient || Date.now() - t0 > seconds * 1000) throw e;
      if (attempt === 1) console.log("Waiting for the database to start...");
      await sleep(1000);
    }
  }
}

async function main() {
  useScriptConnection(); // schema changes go through the Session pooler / direct URL, not the Transaction pooler
  await waitForDb();
  const sql = readFileSync(join(process.cwd(), "db", "schema.sql"), "utf8");
  await pool().query(sql);
  console.log("Database schema is ready.");

  const seeded = await seedOwner(false);
  if (seeded === "created") console.log(`Owner account created: username "${process.env.OWNER_USERNAME || "owner"}" (password from OWNER_PASSWORD in .env).`);
  else if (seeded === "exists") console.log("Owner account already exists (OWNER_* in .env is ignored; use `npm run owner:reset` to reset it).");
  else if (!(await q1("SELECT 1 FROM staff_users WHERE role='owner' AND active"))) {
    console.log("\nNo owner account yet. Add OWNER_USERNAME and OWNER_PASSWORD (8+ characters) to .env, then run `npm run db:init` again.");
  }
  await pool().end();
}

main().catch((e) => {
  const url = (process.env.DATABASE_URL ?? "").replace(/:\/\/([^:]+):[^@]*@/, "://$1:***@");
  console.error(`db:init failed: ${e.message || e.code}`);
  console.error(`  Tried: ${url || "(DATABASE_URL is not set - copy .env.example to .env)"}`);
  if (e.code === "ECONNREFUSED") console.error("  Nothing is listening there. Is Docker running, and does the port in DATABASE_URL match `docker compose ps`?");
  if (e.code === "28P01") console.error("  Wrong password, or a different Postgres on this port. Check `docker compose ps` for the port.");
  process.exit(1);
});
