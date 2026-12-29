import { Rum } from "../components/rum";
import type { Metadata } from "next";
import { Geist, Geist_Mono, IBM_Plex_Sans_Thai } from "next/font/google";
import { connection } from "next/server";
import { AppPreferencesProvider } from "@/components/app-preferences-provider";
import { AuthProvider } from "@/components/auth-provider";
import { LiveEventsProvider } from "@/components/live-events-provider";
import { StoreContextProvider } from "@/components/store-context-provider";
import "./globals.css";

const fontEn = Geist({
  variable: "--font-en",
  subsets: ["latin"],
});

const fontTh = IBM_Plex_Sans_Thai({
  variable: "--font-th",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "StorePilot",
  description: "Store operations dashboard",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Every page needs a fresh script nonce, so none can be built in advance.
  await connection();
  return (
    <html
      lang="th"
      className={`${fontEn.variable} ${fontTh.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <Rum rate={Math.min(1, Number(process.env.RUM_SAMPLE_RATE) || 0)} />
        <AppPreferencesProvider>
          <AuthProvider>
            <StoreContextProvider>
              <LiveEventsProvider>{children}</LiveEventsProvider>
            </StoreContextProvider>
          </AuthProvider>
        </AppPreferencesProvider>
      </body>
    </html>
  );
}
