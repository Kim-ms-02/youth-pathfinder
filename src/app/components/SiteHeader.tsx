"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const MENU = [
  ["/find", "정책 찾기"],
  ["/browse", "정책 둘러보기"],
  ["/about", "이렇게 판단해요"],
] as const;

export function SiteHeader() {
  const path = usePathname();
  return (
    <header className="site-header">
      <div className="container">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />
              <circle cx="12" cy="10" r="2.2" />
            </svg>
          </span>
          Youth Pathfinder
        </Link>
        <nav className="nav" aria-label="주 메뉴">
          {MENU.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
