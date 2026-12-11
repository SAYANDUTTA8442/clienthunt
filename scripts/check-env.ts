// npm run check:env            checks the web app's variables (use it on a copy of your Vercel variables)
// npm run check:env -- --worker  checks the mail worker's variables
// npm run check:env -- --vercel  checks the web app as Vercel would run it (VERCEL=1: Supabase Storage is then mandatory,
//                                because Vercel's disk is read-only). Use this on a copy of your Vercel variables.
import { checkEnv } from "../src/lib/env";

const mode = process.argv.includes("--worker") ? "worker" : "web";
const { errors, warnings } = checkEnv(
  { ...process.env, NODE_ENV: "production", ...(process.argv.includes("--vercel") ? { VERCEL: "1" } : {}) },
  mode,
);
for (const w of warnings) console.log(`WARN   ${w}`);
for (const e of errors) console.log(`ERROR  ${e}`);
console.log(errors.length ? `\n${errors.length} problem(s) to fix.` : `\n${mode} configuration looks good${warnings.length ? " (see warnings)" : ""}.`);
process.exit(errors.length ? 1 : 0);
