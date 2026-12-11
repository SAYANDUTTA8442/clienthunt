import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["nodemailer", "bcryptjs", "pg"],
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
  async headers() {
    // Safe on every page. camera=(self) is needed by the gate-desk QR scanner.
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      // Only the directives that cannot break the existing pages (no script-src, so inline scripts keep working).
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
    ];
    return [{ source: "/:path*", headers: security }];
  },
  // tsconfig has no baseUrl (TypeScript 7 removed it), so give webpack the "@/" alias explicitly.
  webpack: (config) => {
    config.resolve.alias["@"] = path.join(here, "src");
    return config;
  },
};

export default nextConfig;
