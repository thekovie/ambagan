import { describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { generateMetadata as rootMetadata } from "@/app/layout";
import { metadata as inviteMetadata } from "@/app/(auth)/invite/[token]/page";
import { metadata as shareMetadata } from "@/app/s/[token]/layout";
import { config } from "@/proxy";
// The installed Next exports the matcher helper under its older name; next/font only works inside the Next compiler.
vi.mock("server-only", () => ({}));
// The invite page only needs its static metadata here; keep its data and auth imports out.
vi.mock("@/server/auth/invitations", () => ({}));
vi.mock("@/server/db/client", () => ({}));
vi.mock("@/app/(auth)/invite/[token]/invite-accept", () => ({}));
vi.mock("next/font/google", () => ({ Nunito: () => ({ variable: "" }) }));

describe("metadata", () => {
  it("root sets the large card and an og url, and leaves title/image to the pages and the file route", () => {
    const m = rootMetadata();
    expect(m.twitter).toEqual({ card: "summary_large_image" });
    expect(m.openGraph).toMatchObject({ siteName: "ambagan", url: "/" });
  });

  it.each([
    ["invite", inviteMetadata],
    ["share", shareMetadata],
  ])("%s does not replace the inherited openGraph/twitter and carries no name or amount", (_n, m) => {
    expect(m).not.toHaveProperty("openGraph");
    expect(m).not.toHaveProperty("twitter");
    expect(`${m.title} ${m.description}`).not.toMatch(/\d|@/);
  });
});

describe("proxy matcher", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
  it.each(["/opengraph-image", "/opengraph-image/og", "/apple-icon", "/icon.svg", "/manifest.webmanifest", "/app-icon/192", "/app-icon/maskable"])("skips %s", (url) => expect(matches(url)).toBe(false));
  it.each(["/login", "/invite/x", "/s/x", "/privacy"])("runs on %s", (url) => expect(matches(url)).toBe(true));
});
