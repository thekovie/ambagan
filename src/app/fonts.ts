import { Nunito } from "next/font/google";

// One soft rounded family for everything: headings and pesos at semibold, text at medium. Shared by the root layout
// and global-error, which replaces it.
export const nunito = Nunito({
  variable: "--font-nunito",
  subsets: ["latin"],
  display: "swap",
});
