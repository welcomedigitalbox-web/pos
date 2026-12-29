import type { Metadata } from "next";
import { Noto_Sans_Myanmar } from "next/font/google";
import "./globals.css";
import Nav from "./nav";
import { StoreProvider } from "./store-context";
import { AuthProvider } from "./auth-context";
import { LanguageProvider } from "./language-context";

// The slip prints Burmese in this font, so it no longer depends on what the
// till PC has installed.
const myanmar = Noto_Sans_Myanmar({
  weight: ["400", "600", "700"],
  subsets: ["myanmar"],
  variable: "--font-mm",
  display: "swap",
});

export const metadata: Metadata = {
  title: "EBH Business",
  description: "POS system for Edu Baby House",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={myanmar.variable}>
      <body className="text-slate-900">
        <LanguageProvider>
          <AuthProvider>
            <StoreProvider>
              <Nav />
              <main className="nav-shift sm:ml-56 px-4 sm:px-6 pb-16 overflow-x-hidden">{children}</main>
            </StoreProvider>
          </AuthProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
