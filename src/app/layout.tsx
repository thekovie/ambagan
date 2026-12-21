import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ThemeColorSync } from "@/components/theme-color-sync";
import { Toaster } from "@/components/toaster";
import { getBrand } from "@/lib/brand";
import { THEME_COLOR } from "@/lib/theme-color";
import { nunito } from "./fonts";
import "./globals.css";


// Relative image and canonical URLs resolve against APP_URL (not the request: behind a proxy that carries the proxy's host).
// Pages inherit og/twitter title, description and the file-based og image: they must not set their own openGraph/twitter, which would replace this whole object.
export function generateMetadata(): Metadata {
  const brand = getBrand();
  return {
    metadataBase: process.env.APP_URL ? new URL(process.env.APP_URL) : undefined,
    title: { default: brand.siteTitle, template: "%s · ambagan" },
    description: brand.description,
    applicationName: brand.name,
    // A private app: out of search engines. Link previews (chat apps) still work, they do not follow robots.
    robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: brand.name, locale: "en_PH", url: "/" },
    twitter: { card: "summary_large_image" },
    appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
};

// Constant string (no user input): sets the theme class before first paint to avoid a flash.
// A manual choice also sets both theme-color metas (the browser bar), which otherwise follow only the OS; they may not be parsed yet, so it repeats after DOMContentLoaded.
const THEME_INIT = `try{var t=localStorage.getItem("theme");var d=t?t==="dark":matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);if(t){var m=function(){document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){e.setAttribute("content",d?"${THEME_COLOR.dark}":"${THEME_COLOR.light}")})};m();document.addEventListener("DOMContentLoaded",m)}}catch(e){}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Set by src/proxy.ts for the Content-Security-Policy: without it the browser refuses this inline script.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${nunito.variable} h-full`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}
        <Toaster />
        <ThemeColorSync />
      </body>
    </html>
  );
}
