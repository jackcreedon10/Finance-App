import Link from "next/link";
import { formatUsdShort } from "@finance/core";
import { homeCopy } from "@finance/copy";
import type { GoalSummary } from "@/lib/home/data";

const t = homeCopy.goals;

export function GoalsList({ goals }: { goals: GoalSummary[] }) {
  return (
    <section className="card" aria-labelledby="goals-title">
      <div className="card-head">
        <h2 id="goals-title">{t.title}</h2>
        {goals.length > 0 && <Link href="/plan" className="link small">{t.add}</Link>}
      </div>
      {goals.length === 0 ? (
        <>
          <p className="muted">{t.empty}</p>
          <Link href="/plan" className="button secondary">{t.add}</Link>
        </>
      ) : (
        <ul className="rows">
          {goals.map((g) => {
            const pct = Math.round(g.fraction * 100);
            return (
              <li key={g.id} className="goal">
                <div className="row">
                  <p className="row-title">{g.name}</p>
                  <p className="small">{t.saved(formatUsdShort(g.saved), formatUsdShort(g.target))}</p>
                </div>
                <div
                  className="progress"
                  role="progressbar"
                  aria-label={g.name}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-valuetext={`${pct}%`}
                >
                  <span style={{ width: `${Math.max(pct, 2)}%` }} />
                </div>
                <p className="muted small">
                  {pct >= 100 ? t.done : g.monthlyNeeded !== null ? t.perMonth(formatUsdShort(g.monthlyNeeded)) : `${pct}%`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
