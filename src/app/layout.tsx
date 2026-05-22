import type { Metadata } from "next";
import { IBM_Plex_Mono, Space_Grotesk } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Pitwall",
  description: "Replay-first F1 strategy copilot for understanding tyre and pit decisions.",
};

const rootClassName = [
  spaceGrotesk.variable,
  ibmPlexMono.variable,
  "h-full antialiased",
].join(" ");

const bodyClassName = "min-h-full bg-[var(--page)] text-[var(--ink)]";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={rootClassName} suppressHydrationWarning>
      <body className={bodyClassName}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
