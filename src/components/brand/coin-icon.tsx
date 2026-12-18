import { ImageResponse } from "next/og";
import { LOGO_HEX, LOGO_SLICES, LOGO_STROKE, LOGO_VIEWBOX } from "@/components/brand/logo-mark";

/** The coin mark on the pastel ground, as a square PNG. `markRatio` is the mark's share of the side. */
export function coinIcon(side: number, markRatio: number) {
  const mark = Math.round(side * markRatio);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#fff4f2" }}>
        <svg width={mark} height={mark} viewBox={`0 0 ${LOGO_VIEWBOX} ${LOGO_VIEWBOX}`}>
          {LOGO_SLICES.map((slice) => (
            <path key={slice.id} d={slice.d} transform={slice.transform} fill={LOGO_HEX[slice.id]} stroke={LOGO_HEX.ink} strokeWidth={LOGO_STROKE} strokeLinejoin="round" />
          ))}
        </svg>
      </div>
    ),
    { width: side, height: side },
  );
}
