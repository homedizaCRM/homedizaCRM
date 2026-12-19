import { cn } from "@/lib/cn";

/**
 * Horizontal bars in one brand-green hue (magnitude only, so one colour). Every bar carries its
 * value as a visible label and a hover title; the row label is plain text, so nothing relies on
 * colour alone. No blur here: these sit inside glass cards and can hold up to 100 rows.
 */
export function HBars({
  rows,
  className,
  ariaLabel,
}: {
  rows: {
    key: string;
    label: string;
    value: number;
    display?: string;
    title?: string;
    href?: string;
  }[];
  className?: string;
  ariaLabel: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={ariaLabel} className={cn("space-y-2", className)}>
      {rows.map((r) => {
        const pct = Math.max(r.value > 0 ? 2 : 0, Math.round((r.value / max) * 100));
        const shown = r.display ?? r.value.toLocaleString("en-IN");
        return (
          <li key={r.key} title={r.title ?? `${r.label}: ${shown}`} className="group">
            <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
              <span className="text-ink truncate">{r.label}</span>
              <span className="text-brand-900 shrink-0 font-semibold tabular-nums">{shown}</span>
            </div>
            <div className="bg-brand-50 h-2.5 overflow-hidden rounded-full">
              <div
                className="bg-brand-600 group-hover:bg-brand-800 h-full rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Vertical columns for a time series (e.g. brokerage by month), one hue, labelled months on the
 * axis, value label on the tallest and on hover. Columns are buttons-free: the title carries detail.
 */
export function ColumnChart({
  points,
  ariaLabel,
  height = 160,
}: {
  points: { key: string; label: string; value: number; display: string; title: string }[];
  ariaLabel: string;
  height?: number;
}) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const peak = points.reduce((b, p, i) => (p.value > (points[b]?.value ?? 0) ? i : b), 0);
  return (
    <figure aria-label={ariaLabel} className="w-full">
      <div className="border-line flex items-end gap-1.5 border-b sm:gap-2" style={{ height }}>
        {points.map((p, i) => {
          const h = p.value > 0 ? Math.max(3, Math.round((p.value / max) * (height - 22))) : 0;
          return (
            <div
              key={p.key}
              title={p.title}
              className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              <span
                className={cn(
                  "text-brand-900 mb-1 text-[11px] font-semibold whitespace-nowrap tabular-nums",
                  i === peak && p.value > 0 ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                )}
              >
                {p.display}
              </span>
              <div
                className="bg-brand-600 group-hover:bg-brand-800 w-full max-w-10 rounded-t-[4px] transition-colors duration-200"
                style={{ height: h }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5 sm:gap-2">
        {points.map((p) => (
          <span
            key={p.key}
            className="text-ink-muted min-w-0 flex-1 truncate text-center text-[11px]"
          >
            {p.label}
          </span>
        ))}
      </div>
    </figure>
  );
}
