// Server/client import-boundary guard. Walks the real import graph (static imports, re-exports AND dynamic import())
// and fails if code that is compiled for the browser or for the Edge runtime can reach a Node-only module.
// This is the class of bug behind `UnhandledSchemeError: Reading from "node:fs/promises"`:
//   env.ts -> storage.ts -> node:fs/promises, node:path   (env.ts is loaded by src/instrumentation.ts).
// Why not `import "server-only"`? db.ts / storage.ts are also loaded by CLI scripts and these tests under plain Node,
// where that package throws unless run with --conditions=react-server. This test gives the same guarantee in CI.
import test from "node:test";
import assert from "node:assert/strict";
import { builtinModules } from "node:module";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Runtime imports only: `import type ...` and `export type ...` are erased by the compiler and never reach a bundle. */
function specifiers(file: string): string[] {
  const s = stripComments(readFileSync(file, "utf8"));
  const out: string[] = [];
  const re = /(?:^|[\n;])\s*(?:import|export)\s+(?!type\b)(?:[^"'`;]*?\sfrom\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
  for (let m; (m = re.exec(s)); ) out.push(m[1] ?? m[2]);
  return out;
}

function resolveLocal(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")])
    if (existsSync(c) && statSync(c).isFile()) return c;
  throw new Error(`cannot resolve "${spec}" imported from ${path.relative(ROOT, from)}`);
}

function closure(root: string) {
  const files = new Set<string>();
  const externals = new Map<string, string>(); // specifier -> first file that imports it
  const stack = [root];
  while (stack.length) {
    const f = stack.pop()!;
    if (files.has(f)) continue;
    files.add(f);
    for (const spec of specifiers(f)) {
      const local = resolveLocal(f, spec);
      if (local) stack.push(local);
      else if (!externals.has(spec)) externals.set(spec, path.relative(ROOT, f));
    }
  }
  return { files, externals };
}

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const isBuiltin = (s: string) => s.startsWith("node:") || BUILTINS.has(s);
// Packages that only make sense on the server (Node sockets/fs/crypto, secrets or request-scoped server APIs).
const SERVER_ONLY_PACKAGES = ["pg", "bcryptjs", "nodemailer", "node-cron", "qrcode", "next/headers", "next/server"];
// App modules that touch the database, the filesystem, private env or auth internals.
const SERVER_ONLY_MODULES = ["db", "dbconfig", "storage", "auth", "guard", "baseurl", "siteurl", "settings", "users", "mail", "jobs", "checkin", "importer", "activity", "ratelimit", "safefetch", "submission", "qr", "onspot"];

function offenders(root: string, { allowNext = false }: { allowNext?: boolean } = {}) {
  const { files, externals } = closure(root);
  const bad: string[] = [];
  for (const [spec, via] of externals) {
    if (isBuiltin(spec)) bad.push(`${spec} (Node built-in) imported by ${via}`);
    else if (SERVER_ONLY_PACKAGES.includes(spec) && !(allowNext && spec.startsWith("next/"))) bad.push(`${spec} (server-only package) imported by ${via}`);
  }
  for (const f of files) {
    const rel = path.relative(SRC, f).replace(/\\/g, "/");
    if (rel.startsWith("lib/") && SERVER_ONLY_MODULES.includes(rel.slice(4).replace(/\.tsx?$/, ""))) bad.push(`server-only module src/${rel} is reachable`);
  }
  return bad;
}

const all = walk(SRC);
const clientFiles = all.filter((f) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(readFileSync(f, "utf8")));

test("the boundary scanner itself finds the files it should", () => {
  assert.ok(clientFiles.length >= 10, `expected the app's client components, found ${clientFiles.length}`);
  assert.ok(clientFiles.some((f) => f.endsWith("AdminPanel.tsx")));
  // A planted bad chain must be detected (guards against the scanner silently matching nothing).
  assert.ok(specifiers(path.join(SRC, "lib/storage.ts")).includes("node:fs/promises"));
  assert.ok(specifiers(path.join(SRC, "lib/env.ts")).includes("./storagedriver"));
  assert.ok(specifiers(path.join(SRC, "instrumentation.ts")).includes("./lib/env"), "dynamic import() must be followed");
});

test('"use client" modules never reach Node built-ins, the database, storage, or auth internals', () => {
  for (const f of clientFiles) assert.deepEqual(offenders(f), [], `client module ${path.relative(ROOT, f)}`);
});

test("src/lib/env.ts (loaded by instrumentation, compiled for more than one runtime) has no Node-only imports", () => {
  // dbconfig.ts is allowed: it is pure by design (no `pg` import). storage.ts / node:* are not.
  const bad = offenders(path.join(SRC, "lib/env.ts")).filter((b) => !b.includes("src/lib/dbconfig.ts"));
  assert.deepEqual(bad, []);
  assert.ok(!closure(path.join(SRC, "lib/env.ts")).files.has(path.join(SRC, "lib/storage.ts")), "env.ts must not import storage.ts");
});

test("src/instrumentation.ts import chain contains no Node built-ins", () => {
  const { externals } = closure(path.join(SRC, "instrumentation.ts"));
  assert.deepEqual([...externals.keys()].filter(isBuiltin), []);
});

test("Edge middleware only depends on pure modules", () => {
  const bad = offenders(path.join(SRC, "middleware.ts"), { allowNext: true });
  assert.deepEqual(bad, []);
});

test("no NEXT_PUBLIC_ variable is used, and no private variable is read from a client module", () => {
  const SECRET = /process\.env\.(?!NODE_ENV\b|NEXT_PUBLIC_)\w+/;
  for (const f of all) assert.ok(!/NEXT_PUBLIC_/.test(readFileSync(f, "utf8")), `NEXT_PUBLIC_ found in ${path.relative(ROOT, f)}`);
  for (const f of clientFiles) {
    const { files } = closure(f);
    for (const g of files) assert.ok(!SECRET.test(stripComments(readFileSync(g, "utf8"))), `${path.relative(ROOT, g)} reads a private env var and is reachable from client module ${path.relative(ROOT, f)}`);
  }
});
