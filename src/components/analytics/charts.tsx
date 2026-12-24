"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * Overview charts (M40). Hand-drawn SVG in brand tokens, measured to their box so strokes stay
 * 2px. Every chart has a text title around it, values reachable without hover (labels or the
 * figures beside it), and hover plus keyboard focus for the details. No blur here.
 */

const C = {
  main: "var(--color-brand-700)",
  ghost: "var(--color-mint)",
  bar: "var(--color-brand-600)",
  barHover: "var(--color-brand-800)",
  grid: "var(--color-line)",
};

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const path = (pts: [number, number][]) =>
  pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");

/** Clean axis maximum: 1, 2, 5 × 10^n at or above the data. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// ---- Sparkline ---------------------------------------------------------------------------------

/** A small trend for a stat tile: one line, a 10% wash, the last point marked. */
export function Sparkline({
  values,
  label,
  onDark = false,
  className,
}: {
  values: number[];
  label: string;
  onDark?: boolean;
  className?: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 36;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? (w - 8) / (values.length - 1) : 0;
  const pts = values.map(
    (v, i) => [4 + i * step, h - 4 - (v / max) * (h - 10)] as [number, number],
  );
  const stroke = onDark ? "var(--color-mint)" : C.main;
  const last = pts[pts.length - 1];
  return (
    <div ref={ref} className={cn("h-9 w-full", className)} role="img" aria-label={label}>
      {w > 0 && pts.length > 1 ? (
        <svg width={w} height={h} aria-hidden>
          <path
            d={`${path(pts)}L${last![0]},${h}L${pts[0]![0]},${h}Z`}
            fill={stroke}
            opacity={0.12}
          />
          <path
            d={path(pts)}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={last![0]}
            cy={last![1]}
            r={3.5}
            fill={stroke}
            stroke={onDark ? "var(--color-brand-900)" : "white"}
            strokeWidth={2}
          />
        </svg>
      ) : null}
    </div>
  );
}

// ---- Lead flow: running total this month vs last month ----------------------------------------

export function LeadFlow({
  thisMonth,
  lastMonth,
  daysInMonth,
  labels,
}: {
  /** New leads per day, day 1 to today. */
  thisMonth: number[];
  /** New leads per day for all of last month. */
  lastMonth: number[];
  daysInMonth: number;
  labels: {
    title: string;
    thisMonth: string;
    lastMonth: string;
    /** Short month name shown after the day number, e.g. "Dec". */
    dayPrefix: string;
  };
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const run = (xs: number[]) => xs.reduce<number[]>((a, v) => [...a, (a.at(-1) ?? 0) + v], []);
  const a = run(thisMonth);
  const b = run(lastMonth);
  const days = Math.max(daysInMonth, b.length, 2);
  const h = 280;
  const pad = { l: 34, r: 44, t: 12, b: 26 };
  const max = niceMax(Math.max(a.at(-1) ?? 0, b.at(-1) ?? 0));
  const x = (d: number) => pad.l + ((d - 1) / (days - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const pa = a.map((v, i) => [x(i + 1), y(v)] as [number, number]);
  const pb = b.map((v, i) => [x(i + 1), y(v)] as [number, number]);
  const ticks = [0, max / 2, max];
  const xTicks = [1, Math.ceil(days / 2), days];
  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const d = Math.round(((clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (days - 1)) + 1;
    setHover(Math.min(days, Math.max(1, d)));
  };
  const hv = hover;
  const last = pa.at(-1);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-[12px]" aria-hidden>
        <span className="text-ink-soft inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: C.main }} />
          {labels.thisMonth}
        </span>
        <span className="text-ink-soft inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: C.ghost }} />
          {labels.lastMonth}
        </span>
      </div>
      <div ref={ref} className="relative">
        {w > 0 ? (
          <svg
            width={w}
            height={h}
            role="img"
            aria-label={`${labels.title}: ${labels.thisMonth} ${a.at(-1) ?? 0}, ${labels.lastMonth} ${b.at(-1) ?? 0}`}
            tabIndex={0}
            className="focus-visible:ring-brand-600 rounded-xl outline-none focus-visible:ring-2"
            onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(a.length || 1)}
            onBlur={() => setHover(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setHover((d) => Math.max(1, (d ?? 1) - 1));
              if (e.key === "ArrowRight") setHover((d) => Math.min(days, (d ?? 0) + 1));
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={pad.l}
                  x2={w - pad.r}
                  y1={y(t)}
                  y2={y(t)}
                  stroke={C.grid}
                  strokeWidth={1}
                />
                <text
                  x={pad.l - 8}
                  y={y(t) + 4}
                  textAnchor="end"
                  className="fill-ink-muted text-[11px]"
                >
                  {t.toLocaleString("en-IN")}
                </text>
              </g>
            ))}
            {xTicks.map((d) => (
              <text
                key={d}
                x={x(d)}
                y={h - 6}
                textAnchor={d === 1 ? "start" : d === days ? "end" : "middle"}
                className="fill-ink-muted text-[11px]"
              >
                {`${d} ${labels.dayPrefix}`}
              </text>
            ))}
            {pb.length > 1 ? (
              <path
                d={path(pb)}
                fill="none"
                stroke={C.ghost}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : null}
            {pa.length > 1 ? (
              <>
                <path
                  d={`${path(pa)}L${last![0]},${y(0)}L${pa[0]![0]},${y(0)}Z`}
                  fill={C.main}
                  opacity={0.1}
                />
                <path
                  d={path(pa)}
                  fill="none"
                  stroke={C.main}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            ) : null}
            {last ? (
              <>
                <circle
                  cx={last[0]}
                  cy={last[1]}
                  r={4.5}
                  fill={C.main}
                  stroke="white"
                  strokeWidth={2}
                />
                <text
                  x={last[0] + 9}
                  y={last[1] + 4}
                  className="fill-ink text-[12px] font-semibold"
                >
                  {(a.at(-1) ?? 0).toLocaleString("en-IN")}
                </text>
              </>
            ) : null}
            {hv ? (
              <line
                x1={x(hv)}
                x2={x(hv)}
                y1={pad.t}
                y2={h - pad.b}
                stroke="var(--color-ink-muted)"
                strokeWidth={1}
              />
            ) : null}
            {hv && a[hv - 1] !== undefined ? (
              <circle
                cx={x(hv)}
                cy={y(a[hv - 1]!)}
                r={4}
                fill={C.main}
                stroke="white"
                strokeWidth={2}
              />
            ) : null}
            {hv && b[hv - 1] !== undefined ? (
              <circle
                cx={x(hv)}
                cy={y(b[hv - 1]!)}
                r={4}
                fill={C.ghost}
                stroke="white"
                strokeWidth={2}
              />
            ) : null}
          </svg>
        ) : (
          <div style={{ height: h }} />
        )}
        {hv && w > 0 ? (
          <div
            className="border-line pointer-events-none absolute top-2 z-10 min-w-36 rounded-xl border bg-white px-3 py-2 text-[12px] shadow-lg"
            style={{ left: Math.min(Math.max(x(hv) - 72, 0), w - 150) }}
            role="status"
          >
            <p className="text-ink-muted mb-1">{`${hv} ${labels.dayPrefix}`}</p>
            {[
              { v: a[hv - 1], c: C.main, l: labels.thisMonth },
              { v: b[hv - 1], c: C.ghost, l: labels.lastMonth },
            ].map((r) =>
              r.v === undefined ? null : (
                <p key={r.l} className="flex items-center gap-2">
                  <span
                    className="inline-block h-0.5 w-3 rounded-full"
                    style={{ background: r.c }}
                  />
                  <span className="text-ink font-semibold tabular-nums">
                    {r.v.toLocaleString("en-IN")}
                  </span>
                  <span className="text-ink-muted">{r.l}</span>
                </p>
              ),
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---- Columns: 12 months -----------------------------------------------------------------------

export function MonthColumns({
  points,
  ariaLabel,
}: {
  points: { key: string; label: string; value: number; display: string; lines: string[] }[];
  ariaLabel: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 300;
  const pad = { t: 22, b: 24 };
  const max = Math.max(1, ...points.map((p) => p.value));
  const slot = points.length ? w / points.length : 0;
  const bw = Math.min(24, Math.max(6, slot * 0.55));
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const top = points.reduce((best, p, i) => (p.value > (points[best]?.value ?? -1) ? i : best), 0);
  const lastIdx = points.length - 1;
  return (
    <div ref={ref} className="relative">
      {w > 0 ? (
        <svg width={w} height={h} role="img" aria-label={ariaLabel}>
          <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={C.grid} strokeWidth={1} />
          {points.map((p, i) => {
            const cx = slot * i + slot / 2;
            const top0 = y(p.value);
            const bh = y(0) - top0;
            const r = Math.min(4, bh);
            const x0 = cx - bw / 2;
            return (
              <g
                key={p.key}
                tabIndex={0}
                role="button"
                aria-label={`${p.label}: ${p.display}`}
                className="cursor-default outline-none"
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <rect x={slot * i} y={pad.t - 20} width={slot} height={h} fill="transparent" />
                {bh > 0 ? (
                  <path
                    d={`M${x0},${y(0)}V${top0 + r}Q${x0},${top0} ${x0 + r},${top0}H${x0 + bw - r}Q${x0 + bw},${top0} ${x0 + bw},${top0 + r}V${y(0)}Z`}
                    fill={hover === i ? C.barHover : C.bar}
                    opacity={i === lastIdx ? 0.55 : 1}
                    className="transition-[fill] duration-200 motion-reduce:transition-none"
                  />
                ) : null}
                {(i === top || i === lastIdx) && p.value > 0 ? (
                  <text
                    x={cx > w - 36 ? w - 2 : cx < 36 ? 2 : cx}
                    y={top0 - 6}
                    textAnchor={cx > w - 36 ? "end" : cx < 36 ? "start" : "middle"}
                    className="fill-ink text-[11px] font-semibold"
                  >
                    {p.display}
                  </text>
                ) : null}
                {slot >= 30 || (lastIdx - i) % 2 === 0 ? (
                  <text x={cx} y={h - 6} textAnchor="middle" className="fill-ink-muted text-[11px]">
                    {p.label}
                  </text>
                ) : null}
                {hover === i ? (
                  <rect
                    x={x0 - 2}
                    y={pad.t - 2}
                    width={bw + 4}
                    height={y(0) - pad.t + 2}
                    fill="none"
                    stroke="var(--color-brand-600)"
                    strokeWidth={1}
                    rx={5}
                    opacity={0.4}
                  />
                ) : null}
              </g>
            );
          })}
        </svg>
      ) : (
        <div style={{ height: h }} />
      )}
      {hover !== null && w > 0 && points[hover] ? (
        <div
          className="border-line pointer-events-none absolute top-0 z-10 min-w-40 rounded-xl border bg-white px-3 py-2 text-[12px] shadow-lg"
          style={{ left: Math.min(Math.max(slot * hover + slot / 2 - 80, 0), w - 170) }}
          role="status"
        >
          <p className="text-ink text-[14px] font-semibold tabular-nums">{points[hover].display}</p>
          <p className="text-ink-muted mb-1">{points[hover].label}</p>
          {points[hover].lines.map((l) => (
            <p key={l} className="text-ink-soft">
              {l}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---- Segmented bar: brokerage by age -----------------------------------------------------------

const AGE_FILL = [
  "var(--color-brand-200)",
  "var(--color-brand-500)",
  "var(--color-brand-600)",
  "var(--color-brand-800)",
  "var(--color-brand-950)",
];

export function AgeingBar({
  segments,
  ariaLabel,
}: {
  segments: { key: string; label: string; value: number; display: string }[];
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const total = segments.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return null;
  return (
    <div>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
        role="img"
        aria-label={ariaLabel}
      >
        {segments.map((s, i) =>
          s.value > 0 ? (
            <div
              key={s.key}
              title={`${s.label}: ${s.display}`}
              onPointerEnter={() => setHover(s.key)}
              onPointerLeave={() => setHover(null)}
              className="h-full transition-opacity duration-200 motion-reduce:transition-none"
              style={{
                width: `${(s.value / total) * 100}%`,
                background: AGE_FILL[i],
                opacity: hover && hover !== s.key ? 0.45 : 1,
              }}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-3 space-y-1.5 text-[12px]">
        {segments.map((s, i) => (
          <li
            key={s.key}
            className={cn("flex items-center gap-2", hover && hover !== s.key && "opacity-60")}
            onPointerEnter={() => setHover(s.key)}
            onPointerLeave={() => setHover(null)}
          >
            <span
              className="inline-block size-2.5 shrink-0 rounded-sm"
              style={{ background: AGE_FILL[i] }}
            />
            <span className="text-ink-muted">{s.label}</span>
            <span className="text-ink ml-auto font-semibold tabular-nums">{s.display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- Income and costs by month (M47) -----------------------------------------------------------

/**
 * Two bars a month on one axis: income solid, costs outlined (shape tells them apart, not only
 * colour). The legend and the month table beside it carry the figures; hover or focus a month for
 * its profit.
 */
export function IncomeCostColumns({
  points,
  ariaLabel,
  incomeLabel,
  costsLabel,
}: {
  points: {
    key: string;
    label: string;
    income: number;
    costs: number;
    lines: string[];
  }[];
  ariaLabel: string;
  incomeLabel: string;
  costsLabel: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 260;
  const pad = { t: 14, b: 24 };
  const max = niceMax(Math.max(1, ...points.flatMap((p) => [p.income, p.costs])));
  const slot = points.length ? w / points.length : 0;
  const bw = Math.min(16, Math.max(4, (slot - 8) / 2 - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const bar = (x0: number, v: number) => {
    const top0 = y(v);
    const bh = y(0) - top0;
    if (bh <= 0) return null;
    const r = Math.min(4, bh, bw / 2);
    return `M${x0},${y(0)}V${top0 + r}Q${x0},${top0} ${x0 + r},${top0}H${x0 + bw - r}Q${x0 + bw},${top0} ${x0 + bw},${top0 + r}V${y(0)}Z`;
  };
  return (
    <div>
      <div className="text-ink-soft mb-2 flex flex-wrap gap-4 text-[12px]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="bg-brand-600 inline-block size-3 rounded-[3px]" />
          {incomeLabel}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="border-brand-800 bg-brand-100 inline-block size-3 rounded-[3px] border-2"
          />
          {costsLabel}
        </span>
      </div>
      <div ref={ref} className="relative">
        {w > 0 ? (
          <svg width={w} height={h} role="img" aria-label={ariaLabel}>
            {[0.5, 1].map((f) => (
              <line
                key={f}
                x1={0}
                x2={w}
                y1={y(max * f)}
                y2={y(max * f)}
                stroke={C.grid}
                strokeWidth={1}
                strokeDasharray="2 4"
              />
            ))}
            <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={C.grid} strokeWidth={1} />
            {points.map((p, i) => {
              const cx = slot * i + slot / 2;
              const inc = bar(cx - bw - 1, p.income);
              const cost = bar(cx + 1, p.costs);
              return (
                <g
                  key={p.key}
                  tabIndex={0}
                  role="button"
                  aria-label={`${p.label}: ${p.lines.join(", ")}`}
                  className="cursor-default outline-none"
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                >
                  <rect
                    x={slot * i}
                    y={0}
                    width={slot}
                    height={h}
                    fill={hover === i ? "var(--color-brand-50)" : "transparent"}
                  />
                  {inc ? (
                    <path
                      d={inc}
                      fill={hover === i ? C.barHover : C.bar}
                      className="transition-[fill] duration-200 motion-reduce:transition-none"
                    />
                  ) : null}
                  {cost ? (
                    <path
                      d={cost}
                      fill="var(--color-brand-100)"
                      stroke="var(--color-brand-800)"
                      strokeWidth={1.5}
                    />
                  ) : null}
                  {slot >= 34 || i % 2 === 0 ? (
                    <text
                      x={cx}
                      y={h - 6}
                      textAnchor="middle"
                      className="fill-ink-muted text-[11px]"
                    >
                      {p.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        ) : (
          <div style={{ height: h }} />
        )}
        {hover !== null && w > 0 && points[hover] ? (
          <div
            className="border-line pointer-events-none absolute top-0 z-10 min-w-44 rounded-xl border bg-white px-3 py-2 text-[12px] shadow-lg"
            style={{ left: Math.min(Math.max(slot * hover + slot / 2 - 88, 0), w - 180) }}
            role="status"
          >
            <p className="text-ink mb-1 font-semibold">{points[hover].label}</p>
            {points[hover].lines.map((l) => (
              <p key={l} className="text-ink-soft tabular-nums">
                {l}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
