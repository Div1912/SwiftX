import type { Metadata } from "next";
import { Bricolage_Grotesque, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { CatMascot } from "../lib/mascot/CatMascot";
import { MascotContextProvider } from "../lib/mascot/MascotContextProvider";
import "./globals.css";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-display",
  display: "swap",
});

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SWITCH: leave a pool that has no cash",
  description: "Hand your savings to a buyer in one transaction, or move a whole Blend loan. Stellar Testnet. Unaudited.",
};

const THEME_INIT = `(function(){try{localStorage.removeItem("switch-theme");var t=sessionStorage.getItem("switch-theme");var d=t==="dark";if(d){document.documentElement.classList.add("dark");document.documentElement.dataset.theme="dark";}else{document.documentElement.classList.remove("dark");document.documentElement.dataset.theme="light";}}catch(e){document.documentElement.classList.remove("dark");document.documentElement.dataset.theme="light";}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <MascotContextProvider>
          {children}
          <CatMascot />
        </MascotContextProvider>
      </body>
    </html>
  );
}
