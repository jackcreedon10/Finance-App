import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { router, type Href } from "expo-router";
import { cents, formatUsdShort, type Cents } from "@finance/core";
import { widgetsCopy as w } from "@finance/copy";
import { formatDay } from "@/lib/dates";
import {
  WIDGET_SIZE,
  type Milestone,
  type MoneyMix,
  type Pace,
  type Runway,
  type SavingsRate,
  type SpendingCalendar,
  type WidgetId,
} from "@/lib/widgets";
import { radius, space, type, usePalette, type Palette } from "@/lib/theme";

// Home widgets: small visual cards that show where someone stands at a glance. Numbers are worked
// out in lib/widgets.ts from data the rest of the app already uses. Every visual has its number
// written next to it, and each card reads as one sentence to VoiceOver.

const whole = (v: number) => formatUsdShort(cents(Math.round(v / 100) * 100));

export type WidgetData = {
  runway: Runway;
  savingsRate: SavingsRate;
  pace: Pace;
  milestone: Milestone;
  moneyMix: MoneyMix;
  calendar: SpendingCalendar | null;
};

// ---------------------------------------------------------------------------------------------
// Layout: small widgets pair up two to a row; wide ones take the full row.

export function WidgetGrid({ order, data }: { order: WidgetId[]; data: WidgetData }) {
  const rows: WidgetId[][] = [];
  for (const id of order) {
    const last = rows.at(-1);
    if (WIDGET_SIZE[id] === "small" && last && last.length === 1 && WIDGET_SIZE[last[0]!] === "small") last.push(id);
    else rows.push([id]);
  }
  return (
    <View style={{ gap: space[3] }}>
      {rows.map((row) => (
        <View key={row.join("-")} style={{ flexDirection: "row", gap: space[3] }}>
          {row.map((id) => (
            <View key={id} style={{ flex: 1 }}>
              <Widget id={id} data={data} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function Widget({ id, data }: { id: WidgetId; data: WidgetData }) {
  switch (id) {
    case "runway":
      return <RunwayWidget data={data.runway} />;
    case "savingsRate":
      return <SavingsRateWidget data={data.savingsRate} />;
    case "pace":
      return <PaceWidget data={data.pace} />;
    case "milestone":
      return <MilestoneWidget data={data.milestone} />;
    case "moneyMix":
      return <MoneyMixWidget data={data.moneyMix} />;
    case "calendar":
      return <CalendarWidget data={data.calendar} />;
  }
}

function Tile({ title, label, href, children }: { title: string; label: string; href?: Href; children: ReactNode }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={href ? () => router.push(href) : undefined}
      disabled={!href}
      accessible
      accessibilityRole={href ? "button" : "summary"}
      accessibilityLabel={`${title}. ${label}`}
      style={({ pressed }) => [styles.tile, { backgroundColor: p.surface, borderColor: p.border, opacity: pressed ? 0.85 : 1 }]}
    >
      <Text style={[type.eyebrow, { color: p.muted, fontSize: 11 }]} numberOfLines={1}>{title}</Text>
      {children}
    </Pressable>
  );
}

function Big({ children, color }: { children: ReactNode; color?: string }) {
  const p = usePalette();
  return (
    <Text style={{ fontSize: 26, fontWeight: "700", letterSpacing: -0.6, color: color ?? p.text }} numberOfLines={1} adjustsFontSizeToFit>
      {children}
    </Text>
  );
}

function Small({ children, muted = true }: { children: ReactNode; muted?: boolean }) {
  const p = usePalette();
  return <Text style={[type.small, { fontSize: 13, lineHeight: 17, color: muted ? p.muted : p.text }]}>{children}</Text>;
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <Tile title={title} label={text}>
      <Small>{text}</Small>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Cash runway: a half-dial from 0 to 12 months.

function arc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const rad = (d: number) => (d * Math.PI) / 180;
  const sx = cx + r * Math.cos(rad(startDeg));
  const sy = cy + r * Math.sin(rad(startDeg));
  const ex = cx + r * Math.cos(rad(endDeg));
  const ey = cy + r * Math.sin(rad(endDeg));
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M${sx.toFixed(2)},${sy.toFixed(2)} A${r},${r} 0 ${large} 1 ${ex.toFixed(2)},${ey.toFixed(2)}`;
}

function RunwayWidget({ data }: { data: Runway }) {
  const p = usePalette();
  const t = w.runway;
  if (!data) return <Empty title={w.names.runway} text={t.empty} />;
  const months = data.months;
  const label = months < 1 ? t.underMonth : months < 1.05 ? t.month : t.months(months >= 10 ? Math.round(months).toString() : months.toFixed(1));
  const share = Math.min(months / 12, 1);
  return (
    <Tile title={w.names.runway} label={`${label}. ${t.detail(whole(data.cash), whole(data.monthlySpending))}`} href="/accounts">
      <Svg width="100%" height={58} viewBox="0 0 120 64" accessibilityElementsHidden>
        <Path d={arc(60, 60, 50, 180, 360)} stroke={p.border} strokeWidth={10} fill="none" strokeLinecap="round" />
        {share > 0.01 && <Path d={arc(60, 60, 50, 180, 180 + 180 * share)} stroke={p.accent} strokeWidth={10} fill="none" strokeLinecap="round" />}
      </Svg>
      <Big>{label}</Big>
      <Small>{t.detail(whole(data.cash), whole(data.monthlySpending))}</Small>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Savings rate: a ring that fills with the share kept.

function SavingsRateWidget({ data }: { data: SavingsRate }) {
  const p = usePalette();
  const t = w.savingsRate;
  if (!data) return <Empty title={w.names.savingsRate} text={t.empty} />;
  const pct = Math.round(data.rate * 100);
  const detail = data.kept >= 0 ? t.detail(whole(data.kept), data.basedOnMonths) : t.negative(whole(-data.kept), data.basedOnMonths);
  const r = 26;
  const circ = 2 * Math.PI * r;
  const share = Math.min(Math.max(data.rate, 0), 1);
  return (
    <Tile title={w.names.savingsRate} label={`${pct}%. ${detail}`} href="/spending">
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
        <Svg width={64} height={64} viewBox="0 0 64 64" accessibilityElementsHidden>
          <Circle cx={32} cy={32} r={r} stroke={p.border} strokeWidth={8} fill="none" />
          {share > 0 && (
            <Circle
              cx={32}
              cy={32}
              r={r}
              stroke={p.accent}
              strokeWidth={8}
              fill="none"
              strokeDasharray={`${circ * share} ${circ}`}
              strokeLinecap="round"
              transform="rotate(-90 32 32)"
            />
          )}
        </Svg>
        <Big color={pct < 0 ? p.text : p.accent}>{`${pct}%`}</Big>
      </View>
      <Small>{detail}</Small>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Spending pace: solid bar for spent so far, faint bar for where it's heading, tick for usual.

function PaceWidget({ data }: { data: Pace }) {
  const p = usePalette();
  const t = w.pace;
  if (!data || (data.spentSoFar <= 0 && data.typical === null)) return <Empty title={w.names.pace} text={t.empty} />;
  const scale = Math.max(data.projected, data.typical ?? 0, data.spentSoFar, 1) * 1.08;
  const pct = (v: number) => `${Math.min((Math.max(v, 0) / scale) * 100, 100)}%` as const;
  const diff = data.typical === null ? null : data.projected - data.typical;
  const vs =
    diff === null
      ? null
      : Math.abs(diff) < Math.max(5000, (data.typical ?? 0) * 0.05)
        ? t.vsTypical.same
        : diff < 0
          ? t.vsTypical.under(whole(-diff))
          : t.vsTypical.over(whole(diff));
  return (
    <Tile title={w.names.pace} label={`${t.heading(whole(data.projected))}. ${vs ?? ""} ${t.soFar(whole(data.spentSoFar), data.dayOfMonth, data.daysInMonth)}`} href="/spending">
      <Big>{whole(data.projected)}</Big>
      <View style={[styles.track, { backgroundColor: p.border }]} accessibilityElementsHidden>
        <View style={[styles.fill, { width: pct(data.projected), backgroundColor: p.accent, opacity: 0.3 }]} />
        <View style={[styles.fill, { width: pct(data.spentSoFar), backgroundColor: p.accent }]} />
        {data.typical !== null && <View style={[styles.tick, { left: pct(data.typical), backgroundColor: p.text }]} />}
      </View>
      <Small muted={false}>{vs ?? t.heading(whole(data.projected))}</Small>
      <Small>{t.soFar(whole(data.spentSoFar), data.dayOfMonth, data.daysInMonth)}</Small>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Next net worth milestone.

function MilestoneWidget({ data }: { data: Milestone }) {
  const p = usePalette();
  const t = w.milestone;
  if (!data) return <Empty title={w.names.milestone} text={t.empty} />;
  const toGo = cents(data.target - data.netWorth);
  const eta = data.monthsToGo !== null ? t.eta(t.etaMonths(data.monthsToGo)) : t.noTrend;
  return (
    <Tile title={w.names.milestone} label={`${t.target(whole(data.target))}. ${t.toGo(whole(toGo))}. ${eta}`} href="/accounts">
      <Big>{whole(data.target)}</Big>
      <View style={[styles.track, { backgroundColor: p.border }]} accessibilityElementsHidden>
        <View style={[styles.fill, { width: `${Math.round(data.progress * 100)}%`, backgroundColor: p.accent }]} />
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }} accessibilityElementsHidden>
        <Text style={{ fontSize: 11, color: p.muted }}>{whole(data.from)}</Text>
        <Text style={{ fontSize: 11, color: p.muted }}>{whole(data.target)}</Text>
      </View>
      <Small muted={false}>{t.toGo(whole(toGo))}</Small>
      <Small>{eta}</Small>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Where your money lives: a donut of what you own, plus what you owe.

function partColor(kind: "cash" | "investment" | "other", p: Palette): { color: string; opacity: number } {
  return kind === "cash" ? { color: p.accent, opacity: 1 } : kind === "investment" ? { color: p.accent, opacity: 0.5 } : { color: p.muted, opacity: 0.6 };
}

function MoneyMixWidget({ data }: { data: MoneyMix }) {
  const p = usePalette();
  const t = w.moneyMix;
  if (!data) return <Empty title={w.names.moneyMix} text={t.empty} />;
  const r = 38;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const label = [
    t.owned(whole(data.assets)),
    ...data.parts.map((x) => `${t.parts[x.kind]} ${whole(x.amount)}`),
    data.debt > 0 ? t.debtLine(whole(data.debt)) : t.noDebt,
  ].join(". ");
  return (
    <Tile title={w.names.moneyMix} label={label} href="/accounts">
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[4] }}>
        <Svg width={96} height={96} viewBox="0 0 96 96" accessibilityElementsHidden>
          <Circle cx={48} cy={48} r={r} stroke={p.border} strokeWidth={14} fill="none" />
          {data.assets > 0 &&
            data.parts.map((part) => {
              const share = part.amount / data.assets;
              const { color, opacity } = partColor(part.kind, p);
              const el = (
                <Circle
                  key={part.kind}
                  cx={48}
                  cy={48}
                  r={r}
                  stroke={color}
                  strokeOpacity={opacity}
                  strokeWidth={14}
                  fill="none"
                  strokeDasharray={`${Math.max(circ * share - 2, 0.5)} ${circ}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 48 48)"
                />
              );
              offset += circ * share;
              return el;
            })}
        </Svg>
        <View style={{ flex: 1, gap: space[2] }}>
          <Big>{whole(data.assets)}</Big>
          {data.parts.map((part) => {
            const { color, opacity } = partColor(part.kind, p);
            return (
              <View key={part.kind} style={styles.legendRow}>
                <View style={[styles.swatch, { backgroundColor: color, opacity }]} />
                <Text style={[type.small, { color: p.text, flex: 1 }]}>{t.parts[part.kind]}</Text>
                <Text style={[type.small, { color: p.text, fontWeight: "600" }]}>{whole(part.amount)}</Text>
              </View>
            );
          })}
        </View>
      </View>
      <View style={[styles.debtRow, { backgroundColor: data.debt > 0 ? p.urgentBg : p.infoBg }]}>
        <Text style={[type.small, { color: data.debt > 0 ? p.urgent : p.text }]}>{data.debt > 0 ? t.debtLine(whole(data.debt)) : t.noDebt}</Text>
      </View>
    </Tile>
  );
}

// ---------------------------------------------------------------------------------------------
// Spending calendar: darker squares mean bigger spending days. Tap a day to see the amount.

function CalendarWidget({ data }: { data: SpendingCalendar | null }) {
  const p = usePalette();
  const t = w.calendar;
  const [selected, setSelected] = useState<string | null>(null);
  if (!data) return <Empty title={w.names.calendar} text={w.pace.empty} />;
  const cells: (null | (typeof data.days)[number])[] = [...Array(data.leadingBlanks).fill(null), ...data.days];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (typeof cells)[] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const level = (spent: number) => (spent <= 0 || data.max <= 0 ? 0 : 0.18 + 0.82 * Math.sqrt(spent / data.max));
  const pick = selected ? data.days.find((d) => d.date === selected) : null;
  const summary = [
    t.noSpendDays(data.noSpendDays),
    data.busiest ? t.busiest(formatDay(data.busiest.date), whole(data.busiest.spent)) : null,
  ].filter(Boolean).join(". ");

  return (
    <View style={[styles.tile, { backgroundColor: p.surface, borderColor: p.border }]}>
      <Text style={[type.eyebrow, { color: p.muted, fontSize: 11 }]} accessibilityRole="header">{w.names.calendar}</Text>
      <View style={{ flexDirection: "row" }} accessibilityElementsHidden>
        {t.weekdays.map((d, i) => (
          <Text key={i} style={{ flex: 1, textAlign: "center", fontSize: 11, color: p.muted }}>{d}</Text>
        ))}
      </View>
      <View style={{ gap: 4 }}>
        {weeks.map((week, wi) => (
          <View key={wi} style={{ flexDirection: "row", gap: 4 }}>
            {week.map((day, di) =>
              day ? (
                <Pressable
                  key={day.date}
                  onPress={() => setSelected((s) => (s === day.date ? null : day.date))}
                  disabled={day.future}
                  accessibilityRole="button"
                  accessibilityLabel={day.future ? t.dayFuture(formatDay(day.date)) : t.dayLabel(formatDay(day.date), whole(day.spent))}
                  accessibilityState={{ selected: selected === day.date, disabled: day.future }}
                  style={[
                    styles.day,
                    {
                      backgroundColor: day.future ? "transparent" : p.border,
                      borderColor: selected === day.date ? p.text : "transparent",
                    },
                  ]}
                >
                  {!day.future && level(day.spent) > 0 && (
                    <View style={[StyleSheet.absoluteFill, { borderRadius: 6, backgroundColor: p.accent, opacity: level(day.spent) }]} />
                  )}
                  <Text style={{ fontSize: 11, fontWeight: "600", color: level(day.spent) > 0.6 ? p.accentText : day.future ? p.muted : p.text }}>{day.day}</Text>
                </Pressable>
              ) : (
                <View key={`b${wi}-${di}`} style={[styles.day, { backgroundColor: "transparent", borderColor: "transparent" }]} />
              ),
            )}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }} accessibilityElementsHidden>
        <Text style={{ fontSize: 11, color: p.muted }}>{t.less}</Text>
        {[0, 0.3, 0.55, 0.8, 1].map((o) => (
          <Svg key={o} width={12} height={12}>
            <Rect width={12} height={12} rx={3} fill={o === 0 ? p.border : p.accent} fillOpacity={o === 0 ? 1 : o} />
          </Svg>
        ))}
        <Text style={{ fontSize: 11, color: p.muted }}>{t.more}</Text>
      </View>
      <Text style={[type.small, { color: p.text }]} accessibilityLiveRegion="polite">
        {pick ? t.selected(formatDay(pick.date), whole(pick.spent)) : summary}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space[4], gap: space[2], flexGrow: 1 },
  track: { height: 10, borderRadius: 5, overflow: "hidden", position: "relative" },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 5 },
  tick: { position: "absolute", top: -2, bottom: -2, width: 2, marginLeft: -1, borderRadius: 1 },
  legendRow: { flexDirection: "row", alignItems: "center", gap: space[2] },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  debtRow: { borderRadius: radius.sm, paddingVertical: space[2], paddingHorizontal: space[3] },
  day: { flex: 1, aspectRatio: 1.3, borderRadius: 6, alignItems: "center", justifyContent: "center", borderWidth: 1.5, overflow: "hidden" },
});
