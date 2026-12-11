import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveStorageDriver } from "./storagedriver";

/*
 * Where team logos live.
 *   supabase  Supabase Storage (private bucket). Used on Vercel, whose disk is read-only and per-instance.
 *   local     the ./uploads folder. For development and the automated tests.
 * The database only ever stores the object NAME (submissions.logo_path), so moving between the two is a
 * file copy (npm run uploads:migrate) and never a database change.
 *
 * Talks to the Storage REST API with plain fetch, so there is no extra SDK to install. The service-role key
 * only ever exists in server environment variables; the bucket is private and logos are served through
 * /api/logo/[teamId], which keeps the existing permission checks.
 */

export const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function logoDir(): string {
  return path.resolve(process.env.UPLOAD_DIR ?? "./uploads", "logos");
}

/** Object names we create look like CH-7K2P-1733650000000.png. Anything else is rejected before it touches a path or URL. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
export function safeLogoName(name: string): string | null {
  const base = path.basename(name);
  return NAME_RE.test(base) && !base.includes("..") ? base : null;
}

export interface LogoStore {
  readonly driver: "local" | "supabase";
  put(name: string, data: Buffer, mime: string): Promise<void>;
  /** null when the object does not exist */
  get(name: string): Promise<Buffer | null>;
  /** deleting something that is already gone is not an error */
  remove(name: string): Promise<void>;
}

export class StorageError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

// ---------------------------------------------------------------- local disk

export class LocalLogoStore implements LogoStore {
  readonly driver = "local" as const;
  constructor(private dir: () => string = logoDir) {}
  private file(name: string) {
    const n = safeLogoName(name);
    if (!n) throw new StorageError("Invalid logo name");
    return path.join(this.dir(), n);
  }
  async put(name: string, data: Buffer, _mime?: string) {
    await mkdir(this.dir(), { recursive: true });
    await writeFile(this.file(name), data);
  }
  async get(name: string) {
    try {
      return await readFile(this.file(name));
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return null;
      throw e;
    }
  }
  async remove(name: string) {
    await unlink(this.file(name)).catch((e) => {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    });
  }
}

// ---------------------------------------------------------------- Supabase Storage

type FetchFn = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SupabaseLogoStore implements LogoStore {
  readonly driver = "supabase" as const;
  private base: string;
  constructor(
    url: string,
    private key: string,
    private bucket = "logos",
    private fetchFn: FetchFn = (...a) => fetch(...a),
    private timeoutMs = 15_000,
    private retryDelayMs = 250,
  ) {
    this.base = url.replace(/\/+$/, "") + "/storage/v1";
  }

  private headers(extra: Record<string, string> = {}) {
    return { authorization: `Bearer ${this.key}`, apikey: this.key, ...extra };
  }

  /** Retries network faults, 429 and 5xx (3 tries). Other 4xx are final. Safe because every call is idempotent (upsert / read / delete). */
  private async call(method: string, pathPart: string, init: { body?: Uint8Array; headers?: Record<string, string> } = {}): Promise<Response> {
    const objectUrl = `${this.base}${pathPart}`;
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await this.fetchFn(objectUrl, {
          method,
          headers: this.headers(init.headers),
          body: init.body as BodyInit | undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.status !== 429 && res.status < 500) return res;
        last = new StorageError(`Storage answered ${res.status}`, res.status);
      } catch (e) {
        last = e;
      }
      if (attempt < 2) await sleep(this.retryDelayMs * 2 ** attempt);
    }
    throw last instanceof StorageError ? last : new StorageError(`Storage unreachable: ${(last as Error)?.message ?? last}`);
  }

  private obj(name: string) {
    const n = safeLogoName(name);
    if (!n) throw new StorageError("Invalid logo name");
    return `${encodeURIComponent(this.bucket)}/${encodeURIComponent(n)}`;
  }

  private async fail(res: Response, what: string): Promise<never> {
    const text = await res.text().catch(() => "");
    throw new StorageError(`${what} failed (${res.status}) ${text.slice(0, 200)}`, res.status);
  }

  async put(name: string, data: Buffer, mime: string) {
    const res = await this.call("POST", `/object/${this.obj(name)}`, {
      body: new Uint8Array(data),
      headers: { "content-type": mime, "x-upsert": "true", "cache-control": "max-age=3600" },
    });
    if (!res.ok) await this.fail(res, "Logo upload");
  }

  async get(name: string) {
    const res = await this.call("GET", `/object/authenticated/${this.obj(name)}`);
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const text = await res.text().catch(() => "");
    // Supabase reports a missing object as 404, or as 400 with a "not_found" body, depending on version.
    if (res.status === 404 || (res.status === 400 && /not.?found/i.test(text))) return null;
    throw new StorageError(`Logo download failed (${res.status}) ${text.slice(0, 200)}`, res.status);
  }

  async remove(name: string) {
    const res = await this.call("DELETE", `/object/${this.obj(name)}`);
    if (res.ok || res.status === 404) return;
    const text = await res.text().catch(() => "");
    if (res.status === 400 && /not.?found/i.test(text)) return;
    throw new StorageError(`Logo delete failed (${res.status}) ${text.slice(0, 200)}`, res.status);
  }

  /** Creates the private bucket if it doesn't exist yet. Used by `npm run storage:init`. */
  async ensureBucket(maxBytes: number, mimes: string[]): Promise<"created" | "exists"> {
    const got = await this.call("GET", `/bucket/${encodeURIComponent(this.bucket)}`);
    if (got.ok) return "exists";
    const res = await this.call("POST", "/bucket", {
      body: new TextEncoder().encode(
        JSON.stringify({ id: this.bucket, name: this.bucket, public: false, file_size_limit: maxBytes, allowed_mime_types: mimes }),
      ),
      headers: { "content-type": "application/json" },
    });
    if (!res.ok) await this.fail(res, "Creating the bucket");
    return "created";
  }
}

// ---------------------------------------------------------------- choosing the driver

/** Kept for existing callers; the logic lives in ./storagedriver so env.ts can share it without importing node:fs. */
export function storageDriver(env: Record<string, string | undefined> = process.env): "local" | "supabase" {
  return resolveStorageDriver(env);
}

export function supabaseStoreFromEnv(env: Record<string, string | undefined> = process.env): SupabaseLogoStore {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)
    throw new StorageError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to use Supabase Storage.");
  return new SupabaseLogoStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_STORAGE_BUCKET || "logos");
}

let cached: LogoStore | null = null;
export function logoStore(): LogoStore {
  return (cached ??= storageDriver() === "supabase" ? supabaseStoreFromEnv() : new LocalLogoStore());
}
