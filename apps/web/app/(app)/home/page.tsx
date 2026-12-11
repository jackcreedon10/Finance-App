import { homeCopy } from "@finance/copy";
import { loadHome } from "@/lib/home/data";
import { SafeToSpendCard } from "@/components/home/SafeToSpendCard";
import { NetWorthCard } from "@/components/home/NetWorthCard";
import { UpcomingBills } from "@/components/home/UpcomingBills";
import { GoalsList } from "@/components/home/GoalsList";
import { RecentActivity } from "@/components/home/RecentActivity";
import { AlertsList } from "@/components/home/AlertsList";
import { ReconnectBanner } from "@/components/home/ReconnectBanner";
import { EmptyHome } from "@/components/home/EmptyHome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Home · Finance App" };

function greeting(hour: number, name: string | null): string {
  const g = homeCopy.greeting;
  const base = hour < 12 ? g.morning : hour < 18 ? g.afternoon : g.evening;
  return name ? `${base}, ${name}` : base;
}

export default async function HomePage() {
  const data = await loadHome();

  return (
    <div className="home">
      <h1 className="page-title">{greeting(data.greetingHour, data.displayName)}</h1>

      {data.brokenConnections.map((item) => (
        <ReconnectBanner key={item.id} item={item} />
      ))}

      {!data.hasAccounts ? (
        <EmptyHome />
      ) : (
        <>
          {data.safeToSpend ? (
            <SafeToSpendCard data={data.safeToSpend} />
          ) : (
            <section className="card hero">
              <h2 className="eyebrow">{homeCopy.safeToSpend.label}</h2>
              <p className="muted">{homeCopy.safeToSpend.noCashAccounts}</p>
            </section>
          )}
          <AlertsList alerts={data.alerts} />
          <div className="grid">
            <UpcomingBills bills={data.bills} today={data.today} />
            <GoalsList goals={data.goals} />
            {data.netWorth && <NetWorthCard data={data.netWorth} today={data.today} />}
            <RecentActivity transactions={data.transactions} />
          </div>
        </>
      )}
    </div>
  );
}
