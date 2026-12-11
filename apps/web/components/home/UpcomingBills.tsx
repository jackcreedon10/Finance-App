import Link from "next/link";
import { formatUsd } from "@finance/core";
import { homeCopy } from "@finance/copy";
import type { UpcomingBill } from "@/lib/home/data";
import { daysBetween, formatDay } from "@/lib/home/dates";

const t = homeCopy.bills;

function relative(today: string, due: string): string {
  const n = daysBetween(today, due);
  return n <= 0 ? t.today : n === 1 ? t.tomorrow : t.inDays(n);
}

export function UpcomingBills({ bills, today }: { bills: UpcomingBill[]; today: string }) {
  return (
    <section className="card" aria-labelledby="bills-title">
      <div className="card-head">
        <h2 id="bills-title">{t.title}</h2>
        <Link href="/plan" className="link small">{t.seeAll}</Link>
      </div>
      {bills.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="rows">
          {bills.map((b) => (
            <li key={b.id} className="row">
              <div>
                <p className="row-title">{b.name}</p>
                <p className="muted small"><time dateTime={b.dueDate}>{relative(today, b.dueDate)} · {formatDay(b.dueDate)}</time></p>
              </div>
              <p className="row-amount">{formatUsd(b.amount)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
