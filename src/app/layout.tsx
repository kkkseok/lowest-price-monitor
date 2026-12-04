import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Navigation from "@/components/Navigation";
import { ToastProvider } from "@/components/Toast";
import CollectionHealthBanner from "@/components/CollectionHealthBanner";
import HideOnLogin from "@/components/HideOnLogin";
import { CompanyProvider, RoleProvider } from "@/components/RoleProvider";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionRole } from "@/lib/auth";
import { COMPANY_COOKIE, parseCompany } from "@/lib/company";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "최저가 모니터",
  description: "최저가 모니터링 대시보드",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  // 실제 배경(bg-gray-50)과 맞춰 모바일 브라우저 주소창 색이 튀지 않게
  themeColor: "#f9fafb",
  colorScheme: "light",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const jar = await cookies();
  const role = sessionRole(jar.get(SESSION_COOKIE)?.value) ?? "operator";
  const company = parseCompany(jar.get(COMPANY_COOKIE)?.value);
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-gray-50">
        {/* 키보드 사용자가 매 페이지 내비게이션을 건너뛰도록 — 첫 Tab에서만 보인다 */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-blue-700 focus:shadow-md focus:ring-2 focus:ring-blue-500"
        >
          본문으로 건너뛰기
        </a>
        <RoleProvider role={role}>
        <CompanyProvider company={company}>
        <ToastProvider>
          <HideOnLogin>
            <Navigation company={company} />
          </HideOnLogin>
          <main
            id="main"
            tabIndex={-1}
            className="flex-1 max-w-7xl mx-auto w-full px-3 sm:px-4 py-4 sm:py-6 focus:outline-none"
          >
            <HideOnLogin>
              <CollectionHealthBanner />
            </HideOnLogin>
            {children}
          </main>
        </ToastProvider>
        </CompanyProvider>
        </RoleProvider>
      </body>
    </html>
  );
}
