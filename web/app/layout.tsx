import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next, UnifrakturCook } from "next/font/google";
import { Header } from "@/components/Header";
import { SettingsProvider } from "@/lib/settings";
import { SoundProvider } from "@/lib/sound";
import "./globals.css";

const ui = Atkinson_Hyperlegible_Next({ variable: "--font-ui", subsets: ["latin"], adjustFontFallback: false });
const mono = Atkinson_Hyperlegible_Mono({ variable: "--font-code", subsets: ["latin"], adjustFontFallback: false });
const logo = UnifrakturCook({ variable: "--font-logo", subsets: ["latin"], weight: "700" });

export const metadata: Metadata = {
  title: "RedRidingHood",
  description: "Paste a failed CI run. Find why it broke. Fix it in a sandbox.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${ui.variable} ${mono.variable} ${logo.variable} h-full antialiased`}>
      <body className="flex h-full flex-col">
        <SettingsProvider>
          <SoundProvider>
            <Header />
            {children}
          </SoundProvider>
        </SettingsProvider>
      </body>
    </html>
  );
}
