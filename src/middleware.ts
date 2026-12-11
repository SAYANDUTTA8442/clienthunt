import { NextResponse, type NextRequest } from "next/server";
import { SAFE_METHODS, originAllowed } from "@/lib/security";

/**
 * Runs in front of every /api request:
 *  1. rejects cross-site state-changing requests (see originAllowed),
 *  2. stamps a request id, passed to the route (so logs can be matched to a response) and echoed to the client.
 * Kept tiny on purpose: it runs on the Edge runtime for every API call.
 */
export function middleware(req: NextRequest) {
  if (!SAFE_METHODS.has(req.method)) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!originAllowed(req.headers.get("origin"), host)) {
      return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
    }
  }
  const id = req.headers.get("x-vercel-id")?.split("::").pop() || crypto.randomUUID();
  const headers = new Headers(req.headers);
  headers.set("x-request-id", id);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("x-request-id", id);
  return res;
}

export const config = { matcher: ["/api/:path*"] };
