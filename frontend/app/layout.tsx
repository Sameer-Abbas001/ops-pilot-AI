import type { Metadata } from "next";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/newsreader/standard.css";
import "@fontsource-variable/space-grotesk";
import Script from "next/script";
import { RuntimeSettingsProvider } from "./components/RuntimeSettingsProvider";
import "./globals.css";
import "./shell.css";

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
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <Script id="ops-pilot-theme" strategy="beforeInteractive">
          {`try { document.documentElement.dataset.theme = localStorage.getItem('ops-pilot-theme') === 'dark' ? 'dark' : 'light'; localStorage.removeItem('ops_pilot_github_config'); localStorage.removeItem('ops_pilot_terraform_config'); } catch {}`}
        </Script>
        <RuntimeSettingsProvider>{children}</RuntimeSettingsProvider>
      </body>
    </html>
  );
}
