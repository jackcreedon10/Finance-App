"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/home", label: "Home" },
  { href: "/activity", label: "Activity" },
  { href: "/plan", label: "Plan" },
  { href: "/ask", label: "Ask" },
];

/** The four tabs. On phones-size screens they sit at the bottom; on wide screens, at the top. */
export function NavTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="tabs">
      {TABS.map((t) => {
        const current = path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link key={t.href} href={t.href} className="tab" aria-current={current ? "page" : undefined}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
