// Next.js loads this once per server instance, and calls onRequestError for every error nobody caught.
import { errorFields, logger } from "./lib/log";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkEnv } = await import("./lib/env");
  const { errors, warnings } = checkEnv(process.env, "web");
  for (const w of warnings) logger.warn("configuration warning", { detail: w });
  if (errors.length) {
    logger.error("configuration error - the app will not serve requests", { errors });
    // Fail fast in production: an app with a missing/weak SESSION_SECRET or no database must not quietly run.
    if (process.env.NODE_ENV === "production") throw new Error("Invalid configuration: " + errors.join(" | "));
  }
}

type ReqInfo = { path: string; method: string; headers: Record<string, string | string[] | undefined> };
type CtxInfo = { routerKind?: string; routePath?: string; routeType?: string; renderSource?: string };

export async function onRequestError(err: unknown, request: ReqInfo, context: CtxInfo) {
  const rid = request.headers["x-request-id"];
  logger.error("unhandled request error", {
    requestId: Array.isArray(rid) ? rid[0] : rid,
    method: request.method,
    path: request.path.split("?")[0],
    route: context.routePath,
    type: context.routeType,
    ...errorFields(err),
  });
}
