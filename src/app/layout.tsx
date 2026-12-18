import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { headers } from "next/headers";
import { getMessages, getTranslations } from "next-intl/server";
import { CspNonce } from "@/components/pwa/csp-nonce";
import { RegisterServiceWorker } from "@/components/pwa/register-sw";
import "./globals.css";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-poppins",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return {
    title: { default: t("name"), template: `%s · ${t("name")}` },
    description: t("description"),
    applicationName: t("name"),
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: t("name"), statusBarStyle: "black-translucent" },
    icons: { icon: "/icons/icon.svg", apple: "/icons/apple-touch-icon.png" },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#0B3D35",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request headers keeps every page dynamic, so Next can stamp its scripts with the
  // per-request CSP nonce set in src/proxy.ts (static pages cannot carry a nonce).
  const nonce = (await headers()).get("x-nonce");
  const messages = await getMessages();
  return (
    <html lang="en-IN" className={poppins.variable}>
      <body className="min-h-dvh">
        <CspNonce nonce={nonce} />
        <NextIntlClientProvider messages={messages} timeZone="Asia/Kolkata" locale="en">
          {children}
          <RegisterServiceWorker />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
