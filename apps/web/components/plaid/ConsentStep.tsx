"use client";

import { linkingCopy as c } from "@/lib/linking-copy";

interface Props {
  busy: boolean;
  onAgree: () => void;
  onCancel: () => void;
}

/** Privacy and data-use consent shown before Plaid Link opens. Required on every new link. */
export function ConsentStep({ busy, onAgree, onCancel }: Props) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="consent-title" className="mx-auto max-w-md rounded-2xl bg-white p-6 shadow-lg dark:bg-neutral-900">
      <h2 id="consent-title" className="text-xl font-semibold">{c.title}</h2>
      <p className="mt-2 text-neutral-600 dark:text-neutral-300">{c.intro}</p>

      <ul className="mt-5 space-y-4">
        {c.points.map((p) => (
          <li key={p.heading}>
            <p className="font-medium">{p.heading}</p>
            <p className="text-sm text-neutral-600 dark:text-neutral-300">{p.body}</p>
          </li>
        ))}
      </ul>

      <p className="mt-5 text-xs text-neutral-500 dark:text-neutral-400">
        By continuing, you agree to our{" "}
        <a className="underline" href={c.links.privacy} target="_blank" rel="noreferrer">Privacy Policy</a> and{" "}
        <a className="underline" href={c.links.terms} target="_blank" rel="noreferrer">Terms</a>, and to Plaid&apos;s{" "}
        <a className="underline" href={c.links.plaidPrivacy} target="_blank" rel="noreferrer">End User Privacy Policy</a>.
      </p>

      <div className="mt-6 flex flex-col gap-2">
        <button type="button" onClick={onAgree} disabled={busy} className="rounded-xl bg-neutral-900 px-4 py-3 font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900">
          {busy ? "Getting things ready…" : c.agree}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-xl px-4 py-3 text-neutral-600 dark:text-neutral-300">
          {c.cancel}
        </button>
      </div>
    </div>
  );
}
