import { headers } from "next/headers";
import { emailBaseUrl, originFromHeaders, overrideBase, rememberBase } from "./siteurl";

/**
 * The address this request came in on, e.g. "http://192.168.1.10:3000".
 * Pass { remember: true } ONLY from staff-authenticated handlers: the value is stored and later
 * used in emails, so it must never come from an anonymous visitor's (spoofable) headers.
 */
export async function getBaseUrl(opts: { remember?: boolean } = {}): Promise<string> {
  const override = overrideBase();
  if (override) return override;
  const h = await headers();
  const detected = originFromHeaders((n) => h.get(n));
  if (detected && opts.remember) await rememberBase(detected);
  return detected ?? (await emailBaseUrl());
}

/** True when the browser reached us over HTTPS (directly or via a TLS-terminating tunnel/proxy). */
export async function isHttps(): Promise<boolean> {
  const h = await headers();
  return (h.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase() === "https";
}
