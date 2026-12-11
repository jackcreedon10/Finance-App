import { formatUsdShort, cents } from "@finance/core";
import { homeCopy } from "@finance/copy";
import type { NetWorth } from "@/lib/home/data";
import { daysBetween } from "@/lib/home/dates";
import { NetWorthTrend } from "./NetWorthTrend";

const t = homeCopy.netWorth;

export function NetWorthCard({ data, today }: { data: NetWorth; today: string }) {
  const first = data.history[0];
  const change = first ? cents(data.netWorth - first.netWorth) : null;
  const days = first ? Math.max(daysBetween(first.asOf, today), 1) : 0;
  const sign = change !== null && change > 0 ? "+" : "";

  return (
    <section className="card" aria-labelledby="nw-title">
      <div className="card-head">
        <h2 id="nw-title">{t.title}</h2>
      </div>
      <p className="big-number">{formatUsdShort(data.netWorth)}</p>
      <p className="muted small">{t.explain}</p>
      {change !== null && data.history.length > 1 ? (
        <p className="small">{t.change(`${sign}${formatUsdShort(change)}`, days)}</p>
      ) : (
        <p className="muted small">{t.noHistory}</p>
      )}
      {data.history.length > 1 && (
        <NetWorthTrend points={[...data.history, { asOf: today, netWorth: data.netWorth }]} />
      )}
      <dl className="split">
        <div><dt>{t.assets}</dt><dd>{formatUsdShort(data.assets)}</dd></div>
        <div><dt>{t.debts}</dt><dd>{formatUsdShort(data.liabilities)}</dd></div>
      </dl>
    </section>
  );
}
