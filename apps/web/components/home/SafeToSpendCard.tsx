import { formatUsd, formatUsdShort, cents, type Cents } from "@finance/core";
import { homeCopy } from "@finance/copy";
import type { SafeToSpend } from "@/lib/home/data";
import { formatDay } from "@/lib/home/dates";

const t = homeCopy.safeToSpend;

/** The one number up top, with the math one tap away ("show the work"). */
export function SafeToSpendCard({ data }: { data: SafeToSpend }) {
  const amount = data.amount ?? (0 as Cents);
  const shortfall = amount < 0 ? cents(-amount) : null;
  const shown = shortfall ? (0 as Cents) : amount;
  const when = formatDay(data.periodEnd);
  const until =
    data.periodEndSource === "month_end" ? t.untilMonthEnd(when)
    : data.periodEndSource === "income" ? t.untilPayday(when)
    : t.until(when);

  return (
    <section className="card hero" aria-labelledby="sts-label">
      <h2 id="sts-label" className="eyebrow">{t.label}</h2>
      <p className="hero-number" aria-describedby="sts-until">{formatUsdShort(shown)}</p>
      <p id="sts-until" className="muted">{until}</p>

      {data.perDay !== null && !shortfall && data.daysLeft > 1 && (
        <p className="hero-sub">{t.perDay(formatUsdShort(data.perDay))}</p>
      )}
      {shortfall && <p className="note note-warning">{t.shortfall(formatUsd(shortfall))}</p>}
      {data.staleAccounts > 0 && <p className="note">{t.stale(data.staleAccounts)}</p>}
      {data.periodEndSource === "month_end" && <p className="muted small">{t.noPayday}</p>}

      <details className="how">
        <summary>{t.howTitle}</summary>
        <dl className="math">
          <div><dt>{t.rows.cash}</dt><dd>{formatUsd(data.cash)}</dd></div>
          <div><dt>{t.rows.bills}</dt><dd>−{formatUsd(data.billsDue)}</dd></div>
          {data.goalSetAside > 0 && <div><dt>{t.rows.goals}</dt><dd>−{formatUsd(data.goalSetAside)}</dd></div>}
          {data.buffer > 0 && <div><dt>{t.rows.buffer}</dt><dd>−{formatUsd(data.buffer)}</dd></div>}
          <div className="total"><dt>{t.rows.result}</dt><dd>{formatUsd(amount)}</dd></div>
        </dl>
        <p className="muted small">{t.note}</p>
      </details>
    </section>
  );
}
