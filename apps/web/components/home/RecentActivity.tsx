import Link from "next/link";
import { formatUsd, cents } from "@finance/core";
import { homeCopy } from "@finance/copy";
import type { RecentTransaction } from "@/lib/home/data";
import { formatShortDate } from "@/lib/home/dates";

const t = homeCopy.activity;

export function RecentActivity({ transactions }: { transactions: RecentTransaction[] }) {
  return (
    <section className="card" aria-labelledby="activity-title">
      <div className="card-head">
        <h2 id="activity-title">{t.title}</h2>
        <Link href="/activity" className="link small">{t.seeAll}</Link>
      </div>
      {transactions.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="rows">
          {transactions.map((x) => {
            // Plaid sign: positive = money out. Show money in with a plus, never red/green alone.
            const moneyIn = x.amount < 0;
            const shown = formatUsd(cents(Math.abs(x.amount)));
            return (
              <li key={x.id} className="row">
                <div>
                  <p className="row-title">{x.name}</p>
                  <p className="muted small">
                    {formatShortDate(x.date)} · {x.category ?? t.uncategorized}
                    {x.pending && <> · <span className="tag">{t.pending}</span></>}
                  </p>
                </div>
                <p className={moneyIn ? "row-amount in" : "row-amount"}>
                  {moneyIn ? `+${shown}` : shown}
                  <span className="sr-only">{moneyIn ? " received" : " spent"}</span>
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
