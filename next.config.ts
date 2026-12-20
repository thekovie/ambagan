import type { NextConfig } from "next";
import { META_CRAWLER_PATTERN } from "./src/lib/crawlers";

// A URL that is itself a credential (a private share link, an invitation): it must never reach a search engine, a cache or another site.
// X-Robots-Tag for these routes is a separate rule below, so Meta's preview crawlers can be exempted.
const SECRET_URL_HEADERS = [
  // same-origin (not no-referrer): the link never reaches another site, but a form post without JavaScript still carries a real Origin.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cache-Control", value: "private, no-store" },
];

const nextConfig: NextConfig = {
  // Do not tell the world which framework is running.
  poweredByHeader: false,
  // Version-skew protection; an empty build arg (a plain docker build) falls back to the build time.
  deploymentId: process.env.NEXT_DEPLOYMENT_ID || String(Date.now()),
  // Self-contained server (.next/standalone) for the Docker image; the image copies static files and migrations next to it.
  output: "standalone",
  // Every route behind sign-in is per-user and dynamic, so the app does not use
  // cacheComponents / partial prerendering (it would force Suspense around each session read).
  serverExternalPackages: ["better-sqlite3"],
  // Payment QR uploads go through a Server Action (default cap is 1 MB; the app caps images at 1.5 MB).
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  // The Content-Security-Policy (per-request nonce) is set in src/proxy.ts; these cover framing and referrer leaks.
  async headers() {
    return [
      {
        source: "/ocr/:path*",
        // Self-hosted OCR engine and language data: large, and only change with a dependency upgrade.
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Browsers ignore this over plain http; over https it keeps them on https.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      { source: "/s/:path*", headers: SECRET_URL_HEADERS },
      { source: "/invite/:path*", headers: SECRET_URL_HEADERS },
      {
        source: "/:prefix(s|invite)/:path*",
        // Not for Meta's preview crawlers, which read noindex as a robots block and show no card (src/lib/crawlers.ts).
        missing: [{ type: "header", key: "user-agent", value: `.*(${META_CRAWLER_PATTERN}).*` }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
