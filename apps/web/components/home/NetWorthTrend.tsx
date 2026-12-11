"use client";

import { useId, useState } from "react";
import { formatUsdShort, type Cents } from "@finance/core";
import { homeCopy } from "@finance/copy";
import { formatShortDate } from "@/lib/home/dates";

type Point = { asOf: string; netWorth: Cents };

const W = 320;
const H = 72;
const PAD = 6;

/**
 * Single-series trend line: 2px line, recessive baseline, end marker, and a
 * hover/focus readout. Screen readers get a summary label plus a table.
 */
export function NetWorthTrend({ points }: { points: Point[] }) {
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  if (points.length < 2) return null;

  const values = points.map((p) => p.netWorth);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const y = (v: number) => PAD + (1 - (v - min) / span) * (H - PAD * 2);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.netWorth).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  const shown = active ?? last;
  const first = points[0]!;
  const end = points[last]!;
  const label = homeCopy.netWorth.chartLabel(
    formatShortDate(first.asOf), formatShortDate(end.asOf),
    formatUsdShort(first.netWorth), formatUsdShort(end.netWorth),
  );

  function pick(clientX: number, rect: DOMRect) {
    const ratio = (clientX - rect.left) / rect.width;
    setActive(Math.min(last, Math.max(0, Math.round(ratio * last))));
  }

  return (
    <figure className="trend">
      <div className="trend-readout" aria-hidden="true">
        <span>{formatShortDate(points[shown]!.asOf)}</span>
        <strong>{formatUsdShort(points[shown]!.netWorth)}</strong>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        aria-describedby={tableId}
        preserveAspectRatio="none"
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setActive(null)}
      >
        <line x1={PAD} x2={W - PAD} y1={H - 1} y2={H - 1} className="trend-axis" />
        {active !== null && (
          <line x1={x(active)} x2={x(active)} y1={0} y2={H} className="trend-cross" />
        )}
        <path d={d} className="trend-line" vectorEffect="non-scaling-stroke" />
        <circle cx={x(shown)} cy={y(points[shown]!.netWorth)} r={4} className="trend-dot" />
      </svg>
      <table id={tableId} className="sr-only">
        <caption>{homeCopy.netWorth.title}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.asOf}><th scope="row">{formatShortDate(p.asOf)}</th><td>{formatUsdShort(p.netWorth)}</td></tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
