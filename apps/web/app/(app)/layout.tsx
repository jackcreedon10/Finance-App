import Link from "next/link";
import { NavTabs } from "@/components/shell/NavTabs";

/** Signed-in shell: four tabs, Settings, and Ask reachable from anywhere. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <Link href="/home" className="brand">Finance App</Link>
        <NavTabs />
        <Link href="/settings" className="topbar-link">Settings</Link>
      </header>
      <main id="main" className="content">{children}</main>
      <Link href="/ask" className="ask-fab" aria-label="Ask about your money">Ask</Link>
    </div>
  );
}
