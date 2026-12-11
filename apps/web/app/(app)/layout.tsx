import Link from "next/link";

const TABS = [
  { href: "/home", label: "Home" },
  { href: "/activity", label: "Activity" },
  { href: "/plan", label: "Plan" },
  { href: "/ask", label: "Ask" },
];

/** Signed-in shell: four tabs, and Ask reachable from anywhere. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <nav aria-label="Main">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href}>{t.label}</Link>
        ))}
        <Link href="/settings">Settings</Link>
      </nav>
      <main>{children}</main>
      <Link href="/ask" aria-label="Ask about your money">Ask</Link>
    </div>
  );
}
