// npm run uploads:migrate [-- --dry-run]
// Copies every logo from the old ./uploads/logos folder into Supabase Storage, then checks that every logo the
// database refers to is now in the bucket. Local files are NEVER deleted or changed, and re-running is safe.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { q, pool, useScriptConnection } from "../src/lib/db";
import { MIME_BY_EXT, logoDir, safeLogoName, supabaseStoreFromEnv } from "../src/lib/storage";

async function main() {
  useScriptConnection();
  const dry = process.argv.includes("--dry-run");
  const store = supabaseStoreFromEnv();
  const dir = logoDir();
  const files = await readdir(dir).catch(() => [] as string[]);
  let copied = 0, skipped = 0;
  for (const f of files) {
    const name = safeLogoName(f);
    const mime = MIME_BY_EXT[path.extname(f).slice(1).toLowerCase()];
    if (!name || !mime) { console.log(`skip (not a logo file): ${f}`); skipped++; continue; }
    if (dry) { console.log(`would upload ${name}`); copied++; continue; }
    await store.put(name, await readFile(path.join(dir, f)), mime);
    console.log(`uploaded ${name}`);
    copied++;
  }
  console.log(`\n${dry ? "Would upload" : "Uploaded"} ${copied} file(s), skipped ${skipped}. (Folder: ${dir})`);

  const refs = await q<{ code: string; logo_path: string }>(
    "SELECT t.code, s.logo_path FROM submissions s JOIN teams t ON t.id=s.team_id WHERE s.logo_mode='UPLOAD' AND s.logo_path IS NOT NULL",
  );
  let missing = 0;
  if (!dry) {
    for (const r of refs) {
      if ((await store.get(r.logo_path)) === null) { console.log(`MISSING in storage: ${r.code} -> ${r.logo_path}`); missing++; }
    }
    console.log(`Checked ${refs.length} logo reference(s) in the database: ${missing === 0 ? "all present." : missing + " missing (see above)."}`);
  }
  await pool().end();
  if (missing) process.exitCode = 1;
}
main().catch((e) => { console.error("uploads:migrate failed:", e.message); process.exit(1); });
