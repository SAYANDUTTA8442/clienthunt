import { createHmac, randomBytes, randomInt } from "node:crypto";

// No 0/O, 1/I/l to avoid read-out-loud mistakes.
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const PW_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

function pick(chars: string, n: number): string {
  let out = "";
  for (let i = 0; i < n; i++) out += chars[randomInt(chars.length)];
  return out;
}

export function genTeamCode(): string {
  return `CH-${pick(CODE_CHARS, 4)}`;
}

/** Secret stored inside the check-in QR. 24 random bytes => 32 url-safe chars. */
export function genQrToken(): string {
  return randomBytes(24).toString("base64url");
}

export function genPassword(): string {
  return pick(PW_CHARS, 10);
}

/**
 * A password that is a pure function of (secret key, context): the same inputs always give the same 10 characters.
 * The mail worker uses it with the mail JOB id, so if a credentials mail is retried (worker crashed after the
 * SMTP server accepted it, before the job was marked sent) the leader gets the SAME password again instead of a
 * second, different one that would invalidate the first mail. A new job (admin pressed "resend") is a new
 * context, hence a new password. Unbiased: bytes >= 216 are skipped so every character is equally likely.
 */
export function derivePassword(key: string, context: string, length = 10): string {
  if (key.length < 16) throw new Error("derivePassword: key too short");
  const limit = 256 - (256 % PW_CHARS.length);
  let out = "";
  for (let counter = 0; out.length < length; counter++) {
    for (const byte of createHmac("sha256", key).update(`ch-credentials:${context}:${counter}`).digest()) {
      if (byte < limit && out.length < length) out += PW_CHARS[byte % PW_CHARS.length];
    }
  }
  return out;
}

/** Staff accounts get a longer generated password than teams. */
export function genStaffPassword(): string {
  return pick(PW_CHARS, 14);
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
export function looksLikeToken(raw: string): boolean {
  return TOKEN_RE.test(raw);
}
