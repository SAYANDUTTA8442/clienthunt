import { NetworkError, safeGet } from "./safefetch";

// Vercel rejects request bodies over 4.5 MB, so the logo (plus the other form fields) must stay under that.
export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

export type Sniffed = { ext: "png" | "jpg" | "gif" | "webp"; mime: string };

/** Decide by file content, never by the file name or the browser-reported type. SVG is refused on purpose (script risk). */
export function sniffImage(buf: Buffer): Sniffed | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { ext: "png", mime: "image/png" };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return { ext: "jpg", mime: "image/jpeg" };
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a"))
    return { ext: "gif", mime: "image/gif" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP")
    return { ext: "webp", mime: "image/webp" };
  return null;
}

export class SubmitError extends Error {}

// ---------------- project link ----------------

export type ProjectLink = { url: string; kind: "GITHUB" | "WEBSITE" };

export function classifyProjectUrl(raw: string): ProjectLink {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new SubmitError("Project link is not a valid URL (include https://).");
  }
  if (u.protocol !== "https:") throw new SubmitError("Project link must start with https://");
  if (u.username || u.password) throw new SubmitError("Remove the username/password from the link.");
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") || host === "localhost")
    throw new SubmitError("Use a public website or GitHub link, not an IP address or localhost.");

  if (host === "github.com" || host === "www.github.com") {
    const m = u.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/);
    if (!m) throw new SubmitError("GitHub link must point to a repository, e.g. https://github.com/team/project");
    return { url: `https://github.com/${m[1]}/${m[2].replace(/\.git$/, "")}`, kind: "GITHUB" };
  }
  u.hash = "";
  return { url: u.toString(), kind: "WEBSITE" };
}

/**
 * Hard failures (404/410/5xx) reject the submission. If we simply can't tell (timeout, DNS, bot
 * protection answering 401/403/429) we accept it flagged UNVERIFIED so a flaky venue network
 * can't stop a team from submitting; the admin panel shows the flag.
 */
export async function checkProjectUrl(link: ProjectLink): Promise<"VERIFIED" | "UNVERIFIED"> {
  try {
    const r = await safeGet(link.url, { maxBytes: 2048 });
    if (r.status < 400) return "VERIFIED";
    // 401/403/429 usually mean bot protection or GitHub rate-limiting many teams behind one venue IP,
    // not a bad link - so never reject on those. (Anonymous GitHub requests for a private repo get 404.)
    if ([401, 403, 429].includes(r.status)) return "UNVERIFIED";
    if (r.status === 404 || r.status === 410)
      throw new SubmitError(
        link.kind === "GITHUB"
          ? "GitHub repository not found (or it is private). Make it public and check the link."
          : "That page was not found (404). Check the link.",
      );
    throw new SubmitError(`The link responded with an error (${r.status}). Make sure the site is live.`);
  } catch (e) {
    if (e instanceof SubmitError) throw e;
    if (e instanceof NetworkError || (e as Error).name === "AbortError") return "UNVERIFIED";
    throw new SubmitError("That link points to a non-public address and can't be used.");
  }
}

// ---------------- google drive logo ----------------

const ID_RE = /^[A-Za-z0-9_-]{10,}$/;

export function parseDriveFileId(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new SubmitError("Drive link is not a valid URL.");
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || (host !== "drive.google.com" && host !== "docs.google.com"))
    throw new SubmitError("Use a drive.google.com link to a single image file.");
  if (/\/folders\//.test(u.pathname) || /\/drive\/u\/\d+\/folders\//.test(u.pathname))
    throw new SubmitError("That is a folder link. Share the logo image file itself, not a folder.");
  const byPath = u.pathname.match(/\/file\/d\/([^/]+)/);
  const id = byPath?.[1] ?? u.searchParams.get("id");
  if (!id || !ID_RE.test(id)) throw new SubmitError("Couldn't find a file in that Drive link. Use the file's 'Share → Copy link'.");
  return id;
}

/** Fetches the first bytes of the file as an anonymous visitor would. A login/permission page means it isn't public. */
export async function checkDriveImage(fileId: string): Promise<void> {
  let r;
  try {
    r = await safeGet(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`, {
      headers: { range: "bytes=0-4095" },
      maxBytes: 4096,
      timeoutMs: 9000,
    });
  } catch {
    throw new SubmitError(
      "Couldn't reach Google Drive to verify the logo. Try again in a moment, or upload the image instead.",
    );
  }
  if (r.status === 404) throw new SubmitError("Drive file not found. Check the link.");
  if (r.contentType.startsWith("text/html") || r.status === 401 || r.status === 403)
    throw new SubmitError(
      "That Drive file isn't public. Open Share → General access → 'Anyone with the link' (Viewer) and try again.",
    );
  if (r.status >= 400) throw new SubmitError(`Google Drive answered with an error (${r.status}).`);
  if (!sniffImage(r.body))
    throw new SubmitError("That Drive file is not a PNG, JPG, GIF or WebP image.");
}
