import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mintHandoffToken } from "@/server/auth/login-code";
import { sessions, users } from "@/server/db/schema";
import { createTestDb } from "./helpers/db";

const SECRET = "flow-test-secret-flow-test-secret-12345";
const db = createTestDb();

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: () => db }));
// next-auth's Next.js wrapper can't load under vitest; run the same config through Auth.js core, which is what it wraps.
vi.mock("next-auth", async () => {
  // @auth/core is next-auth's own dependency, so resolve it from there.
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const path = createRequire(createRequire(import.meta.url).resolve("next-auth")).resolve("@auth/core");
  const { Auth } = await import(/* @vite-ignore */ pathToFileURL(path).href);
  return { default: (config: () => object) => ({ handlers: { GET: (req: Request) => Auth(req, { ...config(), basePath: "/api/auth" }) } }) };
});

beforeAll(() => {
  Object.assign(process.env, { AUTH_SECRET: SECRET, APP_URL: "http://localhost:3100", ADMIN_EMAIL: "admin@example.com", NODE_ENV: "test" });
  db.insert(users).values({ email: "ana@example.com", name: "Ana" }).run();
  db.insert(users).values({ email: "off@example.com", name: "Off", isActive: false }).run();
});

async function callback(email: string, callbackUrl: string) {
  const { handlers } = await import("@/server/auth/config");
  const token = mintHandoffToken(db, email, new Date(), SECRET);
  const query = new URLSearchParams({ token, email, callbackUrl });
  return handlers.GET(new NextRequest(`http://localhost:3100/api/auth/callback/nodemailer?${query}`));
}

describe("the hand-off runs through the real Auth.js callback", () => {
  it("creates a session cookie and lands on the validated destination", async () => {
    const res = await callback("ana@example.com", "/statements/abc");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://localhost:3100/statements/abc");
    expect(res.headers.get("set-cookie")).toContain("authjs.session-token=");
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });

  it("sends an unsafe destination to the role-based home instead", async () => {
    const res = await callback("ana@example.com", "https://evil.example/x");
    expect(res.headers.get("location")).toBe("http://localhost:3100/");
  });

  it("refuses a deactivated account even with a valid code", async () => {
    const before = db.select().from(sessions).all().length;
    const res = await callback("off@example.com", "/");
    expect(res.headers.get("location")).toContain("error=AccessDenied");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session-token=");
    expect(db.select().from(sessions).all()).toHaveLength(before);
  });
});

