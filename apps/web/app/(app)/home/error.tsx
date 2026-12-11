"use client";

import { homeCopy } from "@finance/copy";

export default function HomeError({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="card" role="alert">
      <p>{homeCopy.loadError}</p>
      <button type="button" className="button secondary" onClick={reset}>Try again</button>
    </section>
  );
}
