import { pool, useScriptConnection } from "../src/lib/db";
import { seedOwner } from "../src/lib/users";

// npm run owner:reset
// Creates the owner from OWNER_USERNAME / OWNER_PASSWORD in .env, or - if that username exists - resets its
// password and makes it an active owner. Use it when the only owner is locked out.
async function main() {
  useScriptConnection();
  const r = await seedOwner(true);
  if (r === "skipped") {
    console.error("Set OWNER_USERNAME and OWNER_PASSWORD (8+ characters) in .env first.");
    process.exitCode = 1;
  } else {
    console.log(`Owner "${process.env.OWNER_USERNAME || "owner"}" ${r === "created" ? "created" : "password reset"}. Log in at /staff.`);
  }
  await pool().end();
}

main().catch((e) => { console.error("owner:reset failed:", e.message); process.exit(1); });
