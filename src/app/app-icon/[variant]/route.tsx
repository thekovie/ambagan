import { coinIcon } from "@/components/brand/coin-icon";

// The maskable mark is smaller so it stays inside the 80% safe circle that launchers crop to.
const VARIANTS = {
  "192": { side: 192, ratio: 150 / 180 },
  "512": { side: 512, ratio: 150 / 180 },
  maskable: { side: 512, ratio: 0.6 },
} as const;

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(VARIANTS).map((variant) => ({ variant }));
}

export async function GET(_req: Request, { params }: RouteContext<"/app-icon/[variant]">) {
  const { variant } = await params;
  const { side, ratio } = VARIANTS[variant as keyof typeof VARIANTS];
  return coinIcon(side, ratio);
}
