import { cn } from "@/lib/cn";

/** The six status tones used across Homediza. Pick by meaning, not by colour. */
export type ChipTone = "emerald" | "amber" | "orange" | "rose" | "sky" | "violet" | "neutral";

const TONES: Record<ChipTone, string> = {
  emerald: "bg-gradient-to-r from-emerald-50 to-emerald-100 text-emerald-800 border-emerald-200/70",
  amber: "bg-gradient-to-r from-amber-50 to-amber-100 text-amber-800 border-amber-200/70",
  orange: "bg-gradient-to-r from-orange-50 to-orange-100 text-orange-800 border-orange-200/70",
  rose: "bg-gradient-to-r from-rose-50 to-rose-100 text-rose-800 border-rose-200/70",
  sky: "bg-gradient-to-r from-sky-50 to-sky-100 text-sky-800 border-sky-200/70",
  violet: "bg-gradient-to-r from-violet-50 to-violet-100 text-violet-800 border-violet-200/70",
  neutral: "bg-gradient-to-r from-gray-50 to-gray-100 text-ink-soft border-line",
};

const DOT: Record<ChipTone, string> = {
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  orange: "bg-orange-500",
  rose: "bg-rose-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  neutral: "bg-gray-400",
};

/** Meaning -> tone. emerald: available/won · amber: hold/follow-up due · orange: hot · rose: lost/overdue · sky: new · violet: site visit */
export const STATUS_TONE: Record<string, ChipTone> = {
  available: "emerald",
  won: "emerald",
  active: "emerald",
  ready_to_move: "emerald",
  hold: "amber",
  follow_up_due: "amber",
  blocked: "amber",
  under_construction: "amber",
  hot: "orange",
  lost: "rose",
  overdue: "rose",
  disabled: "rose",
  sold: "rose",
  rented: "violet",
  new: "sky",
  pre_launch: "sky",
  pending: "sky",
  site_visit: "violet",
  booked: "violet",
};

export function StatusChip({
  tone,
  status,
  children,
  className,
  dot = true,
}: {
  tone?: ChipTone;
  status?: string;
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
}) {
  const t = tone ?? (status ? STATUS_TONE[status] : undefined) ?? "neutral";
  return (
    <span className={cn("chip", TONES[t], className)}>
      {dot ? <span className={cn("size-1.5 rounded-full", DOT[t])} aria-hidden /> : null}
      {children}
    </span>
  );
}
