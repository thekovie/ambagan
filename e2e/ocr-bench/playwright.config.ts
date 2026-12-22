import { randomBytes } from "node:crypto";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// `pnpm ocr:bench`. Not part of CI or `pnpm e2e` (that one only picks up *.spec.ts).
process.env.E2E_AUTH_SECRET ??= randomBytes(32).toString("base64");

const ROOT = path.join(__dirname, "..", "..");
const PORT = "3187";
const BASE_URL = `http://localhost:${PORT}`;
const TMP = path.join(ROOT, "e2e", ".tmp", "ocr-bench");

export default defineConfig({
  testDir: ".",
  testMatch: "bench.ts",
  workers: 1,
  timeout: 600_000,
  reporter: "list",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chromium", baseURL: BASE_URL } }],
  // The same production build and standalone server as the end-to-end test, on its own port and scratch database.
  webServer: {
    command: `node -e "require('fs').rmSync('e2e/.tmp/ocr-bench', { recursive: true, force: true })" && pnpm build && node e2e/serve.mjs`,
    cwd: ROOT,
    url: `${BASE_URL}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      ...(process.env as Record<string, string>),
      E2E_PORT: PORT,
      APP_URL: BASE_URL,
      AUTH_SECRET: process.env.E2E_AUTH_SECRET,
      ADMIN_EMAIL: "admin@e2e.test",
      DATABASE_PATH: path.join(TMP, "ambagan.db"),
      ASSETS_DIR: path.join(TMP, "assets"),
      BACKUP_DIR: path.join(TMP, "backups"),
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "2467",
      SMTP_FROM_EMAIL: "noreply@e2e.test",
    },
  },
});
