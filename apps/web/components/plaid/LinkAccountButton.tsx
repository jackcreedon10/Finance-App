"use client";

import { ConsentStep } from "./ConsentStep";
import { usePlaidLinkFlow } from "./usePlaidLinkFlow";
import { linkingStatusCopy as s } from "@/lib/linking-copy";

/** "Link an account" entry point: consent, then Plaid Link, then a calm confirmation. */
export function LinkAccountButton({ onLinked }: { onLinked?: () => void }) {
  const { state, start, cancel, agree } = usePlaidLinkFlow();

  return (
    <div>
      {(state.step === "idle" || state.step === "error") && (
        <button type="button" onClick={start} className="rounded-xl bg-neutral-900 px-4 py-3 font-medium text-white dark:bg-white dark:text-neutral-900">
          Link an account
        </button>
      )}

      {(state.step === "consent" || state.step === "preparing") && (
        <ConsentStep busy={state.step === "preparing"} onAgree={agree} onCancel={cancel} />
      )}

      <div aria-live="polite" className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">
        {state.step === "saving" && s.saving}
        {state.step === "error" && state.message}
        {state.step === "done" && (
          <div>
            <p>{s.done(state.institutionName)}</p>
            <ul className="mt-2 space-y-1">
              {state.accounts.map((a) => (
                <li key={`${a.name}-${a.mask}`}>
                  {a.name}
                  {a.mask ? ` ••${a.mask}` : ""}
                </li>
              ))}
            </ul>
            {onLinked && (
              <button type="button" onClick={onLinked} className="mt-3 underline">
                Continue
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
