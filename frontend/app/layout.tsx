import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import Script from "next/script";
import { RuntimeSettingsProvider } from "./components/RuntimeSettingsProvider";
import "./globals.css";
import "./shell.css";

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Ops-Pilot - AI Incident Response",
  description:
    "AI-powered DevOps incident response and root cause analysis platform",
  authors: [{ name: "Sameer Abbas", url: "mailto:sanagsa2028@gmail.com" }],
  creator: "Sameer Abbas",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${jetbrainsMono.variable} ${spaceGrotesk.variable}`}
      suppressHydrationWarning
    >
      <body>
        <Script id="ops-pilot-theme" strategy="beforeInteractive">
          {`try { document.documentElement.dataset.theme = localStorage.getItem('ops-pilot-theme') === 'light' ? 'light' : 'dark'; localStorage.removeItem('ops_pilot_github_config'); localStorage.removeItem('ops_pilot_terraform_config'); } catch {}`}
        </Script>
        <RuntimeSettingsProvider>{children}</RuntimeSettingsProvider>
      </body>
    </html>
  );
}
