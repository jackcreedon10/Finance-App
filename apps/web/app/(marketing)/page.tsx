import Link from "next/link";

export default function LandingPage() {
  return (
    <main>
      <h1>Know what you can spend.</h1>
      <p>Connect your accounts, ask questions in plain words, and see what&apos;s coming.</p>
      <Link href="/sign-in">Get started</Link>
    </main>
  );
}
