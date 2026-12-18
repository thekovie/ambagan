import { ImageResponse } from "next/og";
import { getBrand } from "@/lib/brand";
import { LOGO_HEX, LOGO_SLICES, LOGO_STROKE, LOGO_VIEWBOX } from "@/components/brand/logo-mark";

// Rendered per request: the build has no env, so only a request-time render can show the instance owner.
export const dynamic = "force-dynamic";
const size = { width: 1200, height: 630 };

// A static `alt` export can't carry the owner; image metadata generated per request can.
export function generateImageMetadata() {
  const brand = getBrand();
  return [{ id: "og", alt: `${brand.name}: ${brand.tagline} ${brand.siteTitle}`, size, contentType: "image/png" }];
}

const CANDY = "#c42650";

/** The link preview for every page that does not set its own: the coin mark, the wordmark and the tagline on a sticker card. */
export default function OpengraphImage() {
  const brand = getBrand();
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#fff4f2" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 56,
            padding: "56px 84px 56px 64px",
            borderRadius: 56,
            background: "#ffffff",
            border: `6px solid ${LOGO_HEX.ink}`,
            boxShadow: `14px 14px 0 ${CANDY}`,
            color: LOGO_HEX.ink,
          }}
        >
          <svg width={300} height={300} viewBox={`0 0 ${LOGO_VIEWBOX} ${LOGO_VIEWBOX}`}>
            {LOGO_SLICES.map((slice) => (
              <path key={slice.id} d={slice.d} transform={slice.transform} fill={LOGO_HEX[slice.id]} stroke={LOGO_HEX.ink} strokeWidth={LOGO_STROKE} strokeLinejoin="round" />
            ))}
          </svg>
          <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 560 }}>
            <div style={{ fontSize: 132, fontWeight: 800, lineHeight: 1 }}>ambagan</div>
            <div style={{ fontSize: 46, fontWeight: 600 }}>{brand.tagline}</div>
            <div style={{ fontSize: 34, fontWeight: 600 }}>{brand.siteTitle}</div>
            <div style={{ display: "flex", alignSelf: "flex-start", padding: "10px 22px", borderRadius: 28, background: "#ffffff", border: `4px solid ${LOGO_HEX.ink}`, fontSize: 26, fontWeight: 700 }}>
              {brand.positioning}
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
