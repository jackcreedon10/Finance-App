import { homeCopy } from "@finance/copy";
import type { HomeAlert } from "@/lib/home/data";
import { dismissAlert } from "@/app/(app)/home/actions";

const t = homeCopy.alerts;
const ICON: Record<HomeAlert["severity"], string> = { info: "ℹ", warning: "!", urgent: "!" };
const LABEL: Record<HomeAlert["severity"], string> = { info: "Note", warning: "Heads up", urgent: "Important" };

export function AlertsList({ alerts }: { alerts: HomeAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <section aria-labelledby="alerts-title" className="alerts">
      <h2 id="alerts-title" className="sr-only">{t.title}</h2>
      <ul>
        {alerts.map((a) => (
          <li key={a.id} className={`alert alert-${a.severity}`}>
            <span className="alert-icon" aria-hidden="true">{ICON[a.severity]}</span>
            <div className="alert-text">
              <p className="row-title"><span className="sr-only">{LABEL[a.severity]}: </span>{a.title}</p>
              {a.body && <p className="small">{a.body}</p>}
            </div>
            <form action={dismissAlert}>
              <input type="hidden" name="alertId" value={a.id} />
              <button type="submit" className="icon-button" aria-label={`${t.dismiss}: ${a.title}`}>×</button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
