import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Youth Pathfinder",
  description: "받을 수 있는 청년정책을 찾아 신청까지 연결합니다.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        {children}
        <footer>
          참고용이며 최종 자격은 기관이 판단합니다 / 입력한 정보는 저장하지 않습니다
        </footer>
      </body>
    </html>
  );
}
