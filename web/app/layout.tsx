import type { Metadata } from "next";
import { Chakra_Petch, JetBrains_Mono, UnifrakturCook } from "next/font/google";
import "./globals.css";

const ui = Chakra_Petch({ variable: "--font-ui", subsets: ["latin"], weight: ["400", "500", "700"] });
const mono = JetBrains_Mono({ variable: "--font-code", subsets: ["latin"] });
const logo = UnifrakturCook({ variable: "--font-logo", subsets: ["latin"], weight: "700" });

export const metadata: Metadata = {
  title: "RedRidingHood",
  description: "Paste a failed CI run. Find why it broke. Fix it in a sandbox.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${ui.variable} ${mono.variable} ${logo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
