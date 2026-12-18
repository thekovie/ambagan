import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "@/app/manifest";
import { GET, generateStaticParams, dynamicParams } from "@/app/app-icon/[variant]/route";

vi.mock("server-only", () => ({}));

afterEach(() => vi.unstubAllEnvs());

const icon = async (variant: string) => {
  const res = await GET(new Request(`http://x/app-icon/${variant}`), { params: Promise.resolve({ variant }) } as never);
  const bytes = Buffer.from(await res.arrayBuffer());
  return { type: res.headers.get("content-type"), w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
};

describe("manifest", () => {
  it("is a standalone app with three icons, one maskable", () => {
    const m = manifest();
    expect(m).toMatchObject({ name: "ambagan", short_name: "ambagan", start_url: "/", scope: "/", display: "standalone", theme_color: "#fff4f2", background_color: "#fff4f2" });
    expect(m.icons?.map((i) => [i.sizes, i.purpose])).toEqual([
      ["192x192", "any"],
      ["512x512", "any"],
      ["512x512", "maskable"],
    ]);
  });

  it("description follows INSTANCE_OWNER", () => {
    vi.stubEnv("INSTANCE_OWNER", "");
    const unset = manifest().description;
    vi.stubEnv("INSTANCE_OWNER", "Kovie");
    expect(manifest().description).toContain("Kovie");
    expect(unset).not.toContain("Kovie");
  });
});

describe("app-icon route", () => {
  it("prebuilds exactly the three variants and 404s the rest", () => {
    expect(generateStaticParams().map((p) => p.variant).sort()).toEqual(["192", "512", "maskable"]);
    expect(dynamicParams).toBe(false);
  });

  it.each([
    ["192", 192],
    ["512", 512],
    ["maskable", 512],
  ])("%s is a %i px PNG", async (variant, side) => {
    expect(await icon(variant)).toEqual({ type: "image/png", w: side, h: side });
  });
});
