import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import AppTabs from "@/components/AppTabs";
import "./globals.css";

export const metadata: Metadata = {
  title: "Brand Forge — Branding Studio & News Revamp",
  description: "A calm workspace to name a brand, shape its identity, create campaign visuals and revamp verified news.",
};

export const viewport: Viewport = {
  themeColor: "#08090c",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body className="flex h-screen flex-col overflow-hidden">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
        />
        <AppTabs />
        <div className="min-h-0 flex-1">{children}</div>
      </body>
    </html>
  );
}
