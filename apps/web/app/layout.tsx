import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SWITCH: move your Blend loan in one transaction",
  description: "Atomic Blend V2 loan migration on Stellar Testnet. Unaudited.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
