import { coinIcon } from "@/components/brand/coin-icon";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** The home-screen icon: the coin mark on the pastel ground. */
export default function AppleIcon() {
  return coinIcon(180, 150 / 180);
}
