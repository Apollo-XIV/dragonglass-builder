/**
 * The currency details view's graph: a scope's liquid funds over time, hand-drawn in SVG.
 *
 * The points are `balancePoints` (`core/currency/history.ts`): one per calendar date with
 * something in the scope, at its closing balance. The x axis is discrete, so the points are
 * evenly spaced whatever the dates, and a break mark on the axis says where days were skipped.
 * A step line holds each balance until the next. Tapping or scrubbing reads a point into the
 * header, which shows the latest until then, with a haptic tick per point.
 */

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { formatValue } from "../../core/currency/format";
import type { BalancePoint } from "../../core/currency/history";
import { Empty } from "./components";
import { TICK } from "./narrow/constants";
import { useHaptics } from "./narrow/platform";
import { Amount } from "./purse";

/** How many date labels fit before they are thinned. */
export const MAX_DATE_LABELS = 7;

const HEIGHT = 184;
const PAD = { top: 12, right: 14, bottom: 26, left: 44 };

/**
 * The y axis's top, in the smallest coin: twice a round step in gold (1, 2, 2.5 or 5 times a
 * power of ten), so the three gridlines (none, one step, two) are labelled in round gold.
 */
export function axisTop(max: number, gold = 100): number {
  const half = Math.max(max, 1) / gold / 2;
  const power = 10 ** Math.floor(Math.log10(half));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= half) ?? 10 * power;
  return step * 2 * gold;
}

/** Which points get a date label: all up to `MAX_DATE_LABELS`, then every nth, and always the last. */
export function labelledPoints(count: number, most = MAX_DATE_LABELS): Set<number> {
  if (count <= most) return new Set(Array.from({ length: count }, (_, i) => i));
  const stride = Math.ceil(count / most);
  const out = new Set<number>();
  for (let i = 0; i < count; i += stride) out.add(i);
  // The last always reads; the one before it gives way if the two would touch.
  for (let i = count - 1; i > count - stride && i > 0; i--) out.delete(i);
  out.add(count - 1);
  return out;
}

const dateOf = (date: string): Date => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
};
const shortDate = (date: string): string => dateOf(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const longDate = (date: string): string =>
  dateOf(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long", year: "numeric" });

export function BalanceGraph({ points }: { points: BalancePoint[] }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [picked, setPicked] = useState<number | undefined>();
  const haptics = useHaptics();
  const scrubbing = useRef(false);
  const labelId = useId();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = (): void => setWidth(Math.max(200, Math.round(el.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [points.length >= 2]); // eslint-disable-line react-hooks/exhaustive-deps

  if (points.length < 2)
    return <Empty>Two days with transactions draw a graph. Spend or earn something on another day and it starts here.</Empty>;

  const n = points.length;
  const at = picked !== undefined && picked < n ? picked : n - 1;
  const top = axisTop(Math.max(...points.map((p) => p.balance)));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number): number => PAD.left + (plotW * i) / (n - 1);
  const y = (value: number): number => PAD.top + plotH * (1 - Math.max(0, value) / top);
  const base = PAD.top + plotH;

  // A step line: across at each balance, then down or up to the next.
  let line = `M${x(0)},${y(points[0].balance)}`;
  for (let i = 1; i < n; i++) line += ` H${x(i)} V${y(points[i].balance)}`;
  const area = `${line} V${base} H${x(0)} Z`;
  const labels = labelledPoints(n);
  const gaps = points.some((p) => p.gapBefore);

  const pick = (i: number): void => {
    const next = Math.max(0, Math.min(n - 1, i));
    if (next !== at) haptics.buzz(TICK.haptic);
    setPicked(next);
  };
  const fromPointer = (clientX: number, svg: SVGSVGElement): void => {
    const rect = svg.getBoundingClientRect();
    pick(Math.round(((clientX - rect.left - PAD.left) / plotW) * (n - 1)));
  };

  const point = points[at];
  return (
    <div className="dg-currency-graph">
      <div className="dg-currency-graph-head" aria-live="polite">
        <span className="dg-currency-graph-value">
          <Amount amount={formatValue(point.balance)} still />
        </span>
        <span className="dg-currency-graph-date">{at === n - 1 && picked === undefined ? `Latest · ${longDate(point.date)}` : longDate(point.date)}</span>
      </div>
      <span id={labelId} className="dg-sr-only">
        Balance by date
      </span>
      <div ref={box} className="dg-currency-graph-box">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="slider"
          tabIndex={0}
          aria-labelledby={labelId}
          aria-valuemin={0}
          aria-valuemax={n - 1}
          aria-valuenow={at}
          aria-valuetext={`${longDate(point.date)}: ${formatValue(point.balance).plain}`}
          onPointerDown={(e) => {
            scrubbing.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            fromPointer(e.clientX, e.currentTarget);
          }}
          onPointerMove={(e) => {
            if (scrubbing.current) fromPointer(e.clientX, e.currentTarget);
          }}
          onPointerUp={() => (scrubbing.current = false)}
          onPointerCancel={() => (scrubbing.current = false)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "Home" ? -n : e.key === "End" ? n : 0;
            if (!step) return;
            e.preventDefault();
            pick(at + step);
          }}
        >
          {[0, 0.5, 1].map((f) => (
            <g key={f} className="dg-graph-grid">
              <line x1={PAD.left} x2={width - PAD.right} y1={y(top * f)} y2={y(top * f)} />
              <text x={PAD.left - 8} y={y(top * f)} dy="0.35em" textAnchor="end">
                {goldLabel(top * f)}
              </text>
            </g>
          ))}
          <path className="dg-graph-area" d={area} />
          <path className="dg-graph-line" d={line} />
          <line className="dg-graph-cursor" x1={x(at)} x2={x(at)} y1={PAD.top} y2={base} />
          {points.map((p, i) => (
            <circle key={p.date} className={i === at ? "dg-graph-dot is-picked" : "dg-graph-dot"} cx={x(i)} cy={y(p.balance)} r={i === at ? 5 : 3} />
          ))}
          {points.map((p, i) =>
            p.gapBefore ? (
              // Two short slashes across the axis, halfway between the dates either side of the skip.
              <path key={`gap-${p.date}`} className="dg-graph-break" d={breakMark((x(i - 1) + x(i)) / 2, base)} />
            ) : null,
          )}
          {points.map((p, i) =>
            labels.has(i) ? (
              <text
                key={`label-${p.date}`}
                className={i === at ? "dg-graph-date is-picked" : "dg-graph-date"}
                x={x(i)}
                y={HEIGHT - 6}
                textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
              >
                {shortDate(p.date)}
              </text>
            ) : null,
          )}
        </svg>
      </div>
      {gaps ? <p className="dg-currency-caption">Days with nothing in them are left out; a break on the axis marks where.</p> : null}
    </div>
  );
}

/** `50G`, `2.5G`: a gridline's value in gold. */
function goldLabel(value: number): string {
  const gold = value / 100;
  return `${Number.isInteger(gold) ? gold.toLocaleString() : gold.toFixed(1)}G`;
}

function breakMark(cx: number, cy: number): string {
  return `M${cx - 5},${cy + 5} L${cx - 1},${cy - 5} M${cx + 1},${cy + 5} L${cx + 5},${cy - 5}`;
}
