import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "leaflet/dist/leaflet.css";
import { SafeProviders } from "@/components/providers/SafeProviders";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/theme";
import { TEXT_SIZE_BOOTSTRAP_SCRIPT } from "@/lib/text-size";
import { INSTALL_BOOTSTRAP_SCRIPT } from "@/lib/pwa-install";
import { NATIVE_BOOTSTRAP_SCRIPT } from "@/lib/native-bootstrap";
import { BOOT_WATCHDOG_SCRIPT } from "@/lib/boot-watchdog";
import { InlineScript } from "@/components/utils/InlineScript";

/**
 * Overpass, corrected for Yoruba tone marks (scripts/route-font.py) and served
 * from this app. globals.css and tailwind.config.ts read the variable.
 */
const route = localFont({
  src: "./fonts/route.woff2",
  weight: "400 900",
  display: "swap",
  variable: "--font-route",
});

export const metadata: Metadata = {
  title: {
    default: "TCN Protocol Central Application",
    template: "%s · TCNP",
  },
  description: "Enterprise Central Application System for The Covenant Nation Protocol",
  applicationName: "TCN Protocol Central Application",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon-192.png",
    apple: "/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    // White figures on the hood, which pads itself by the safe area.
    statusBarStyle: "black-translucent",
    title: "TCNP Central",
  },
  // Stop iOS from turning call-signs / IDs into phone links; explicit tel: links still work
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  // The hood is this near-black in both themes.
  themeColor: "#06080B",
  width: "device-width",
  initialScale: 1,
  // NOTE: no maximumScale — pinch zoom must stay available (WCAG 1.4.4).
  // iOS input auto-zoom is prevented via 16px form-control font-size in globals.css.
  // Required for env(safe-area-inset-*) to resolve on notched devices
  viewportFit: "cover",
};


export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={route.variable}>
        {/* Apply saved theme before first paint — prevents light-mode flash for dark users */}
        <InlineScript html={THEME_BOOTSTRAP_SCRIPT} />
        {/* And the saved text size, so the page is never laid out twice */}
        <InlineScript html={TEXT_SIZE_BOOTSTRAP_SCRIPT} />
        {/* Inside the native phone app the app owns the screen edges; mark the
            page before first paint so nothing reserves that space twice. */}
        <InlineScript html={NATIVE_BOOTSTRAP_SCRIPT} />
        {/* Catch the browser's install offer before the app loads — it fires
            once, long before any install button has mounted (lib/pwa-install). */}
        <InlineScript html={INSTALL_BOOTSTRAP_SCRIPT} />
        {/* Notices when the app's own code never arrives, and offers a reload
            instead of a loading bar that moves for ever (lib/boot-watchdog). */}
        <InlineScript html={BOOT_WATCHDOG_SCRIPT} />
        <SafeProviders>
          {children}
        </SafeProviders>
      </body>
    </html>
  );
}
