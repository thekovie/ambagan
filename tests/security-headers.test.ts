import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { isMetaCrawler } from "@/lib/crawlers";

describe("next.config headers", () => {
  it("does not advertise the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("treats /s/ links and /invite/ links as secret URLs: same-origin referrer, no indexing, no caching", async () => {
    const rules = await nextConfig.headers!();
    for (const source of ["/s/:path*", "/invite/:path*"]) {
      const rule = rules.find((r) => r.source === source);
      expect(rule, source).toBeDefined();
      const headers = Object.fromEntries(rule!.headers.map((h) => [h.key, h.value]));
      expect(headers["Referrer-Policy"]).toBe("same-origin");
      expect(headers["Cache-Control"]).toBe("private, no-store");
    }
    const robots = rules.find((r) => r.source === "/:prefix(s|invite)/:path*");
    expect(robots!.headers).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }]);
  });

  it("skips X-Robots-Tag only for Meta's preview crawlers, which read noindex as a block", async () => {
    const rules = await nextConfig.headers!();
    const missing = rules.find((r) => r.source === "/:prefix(s|invite)/:path*")!.missing!;
    expect(missing).toHaveLength(1);
    const ua = new RegExp(`^${missing[0].value}$`);
    expect(ua.test("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")).toBe(true);
    expect(ua.test("meta-externalagent/1.1")).toBe(true);
    expect(ua.test("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(false);
    expect(ua.test("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(false);
  });

  it("keeps the framing and sniffing protections on everything", async () => {
    const rules = await nextConfig.headers!();
    const all = Object.fromEntries(rules.find((r) => r.source === "/:path*")!.headers.map((h) => [h.key, h.value]));
    expect(all["X-Frame-Options"]).toBe("DENY");
    expect(all["X-Content-Type-Options"]).toBe("nosniff");
  });
});

describe("isMetaCrawler", () => {
  it("spots Meta's preview crawlers only", () => {
    expect(isMetaCrawler("facebookexternalhit/1.1")).toBe(true);
    expect(isMetaCrawler("Facebot")).toBe(true);
    expect(isMetaCrawler("meta-externalagent/1.1")).toBe(true);
    expect(isMetaCrawler("Mozilla/5.0 Googlebot/2.1")).toBe(false);
    expect(isMetaCrawler(null)).toBe(false);
  });
});
