import type { Metadata, Viewport } from "next";
import { Noto_Sans_KR } from "next/font/google";
import type { ReactNode } from "react";
import policyFile from "../../data/policies.json" with { type: "json" };
import { SiteHeader } from "./components/SiteHeader.tsx";
import "./globals.css";

// Korean glyphs are large, so they load as the page needs them instead of being preloaded.
const notoSans = Noto_Sans_KR({ weight: ["400", "500", "700", "900"], display: "swap", preload: false, variable: "--font-sans" });

export const metadata: Metadata = {
  title: { default: "Youth Pathfinder", template: "%s | Youth Pathfinder" },
  description: "받을 수 있는 청년정책을 찾아 신청까지 연결합니다.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" className={notoSans.variable}>
      <body>
        <SiteHeader />
        {children}
        <footer className="site-footer">
          <div className="container">
            <div>
              <strong>Youth Pathfinder</strong>
              <p>참고용이며 최종 자격은 기관이 판단합니다 / 입력한 정보는 저장하지 않습니다</p>
              <p>신청은 각 기관에서 직접 해 주세요.</p>
            </div>
            <div>
              <p>정책 데이터 기준일 {policyFile.snapshotDate}</p>
              <p>출처: 행정안전부 공공서비스(혜택) 정보, 온통청년, 각 기관 공고문</p>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
