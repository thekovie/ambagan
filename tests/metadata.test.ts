import { describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { generateMetadata as rootMetadata } from "@/app/layout";
import { generateMetadata as inviteMetadata } from "@/app/(auth)/invite/[token]/page";
import { generateMetadata as shareMetadata } from "@/app/s/[token]/layout";
import { config } from "@/proxy";
// The installed Next exports the matcher helper under its older name; next/font only works inside the Next compiler.
vi.mock("server-only", () => ({}));
// The invite page only needs its metadata here; keep its data and auth imports out.
vi.mock("@/server/auth/invitations", () => ({}));
vi.mock("@/server/db/client", () => ({}));
vi.mock("@/app/(auth)/invite/[token]/invite-accept", () => ({}));
vi.mock("next/font/google", () => ({ Nunito: () => ({ variable: "" }) }));
const ua = vi.hoisted(() => ({ value: "Mozilla/5.0 (iPhone)" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": ua.value }) }));

describe("metadata", () => {
  it("root sets the large card and an og url, and leaves title/image to the pages and the file route", () => {
    const m = rootMetadata();
    expect(m.twitter).toEqual({ card: "summary_large_image" });
    expect(m.openGraph).toMatchObject({ siteName: "ambagan", url: "/" });
  });

  it.each([
    ["invite", inviteMetadata],
    ["share", shareMetadata],
  ])("%s does not replace the inherited openGraph/twitter and carries no name or amount", async (_n, get) => {
    const m = await get();
    expect(m).not.toHaveProperty("openGraph");
    expect(m).not.toHaveProperty("twitter");
    expect(`${m.title} ${m.description}`).not.toMatch(/\d|@/);
  });

  it("share pages keep noindex for everyone but Meta's preview crawler, which reads it as a block", async () => {
    ua.value = "Mozilla/5.0 (compatible; Googlebot/2.1)";
    expect((await shareMetadata()).robots).toEqual({ index: false, follow: false, nocache: true });
    ua.value = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
    expect((await shareMetadata()).robots).toBeNull();
  });

  it("invite pages inherit the root noindex except for Meta's preview crawler", async () => {
    ua.value = "Mozilla/5.0 (compatible; Googlebot/2.1)";
    expect(await inviteMetadata()).not.toHaveProperty("robots");
    ua.value = "facebookexternalhit/1.1";
    expect((await inviteMetadata()).robots).toBeNull();
  });
});

describe("proxy matcher", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
  it.each(["/opengraph-image", "/opengraph-image/og", "/apple-icon", "/icon.svg", "/manifest.webmanifest", "/app-icon/192", "/app-icon/maskable"])("skips %s", (url) => expect(matches(url)).toBe(false));
  it.each(["/login", "/invite/x", "/s/x", "/privacy"])("runs on %s", (url) => expect(matches(url)).toBe(true));
});
