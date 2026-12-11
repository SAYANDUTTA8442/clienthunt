// npm run storage:init  - creates the private logo bucket in Supabase Storage (if missing) and proves it works
// by uploading, reading back and deleting a tiny test image.
import { MAX_LOGO_BYTES } from "../src/lib/submission";
import { MIME_BY_EXT, supabaseStoreFromEnv } from "../src/lib/storage";

const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function main() {
  const store = supabaseStoreFromEnv();
  const r = await store.ensureBucket(MAX_LOGO_BYTES, Object.values(MIME_BY_EXT));
  console.log(`Bucket "${process.env.SUPABASE_STORAGE_BUCKET || "logos"}": ${r}.`);
  const name = `healthcheck-${Date.now()}.png`;
  await store.put(name, PNG_1x1, "image/png");
  const back = await store.get(name);
  if (!back || !back.equals(PNG_1x1)) throw new Error("Read-back did not match what was uploaded.");
  await store.remove(name);
  if ((await store.get(name)) !== null) throw new Error("Test object still exists after delete.");
  console.log("Upload, download and delete all work. Storage is ready.");
}

main().catch((e) => {
  console.error(`storage:init failed: ${e.message}`);
  console.error("  Check SUPABASE_URL (https://<ref>.supabase.co) and SUPABASE_SERVICE_ROLE_KEY (the secret service_role key, not the anon key).");
  process.exit(1);
});
