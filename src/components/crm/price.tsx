import { formatINR, formatPerSqft, formatPriceRange, type Paise } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Prices are brand-900, 22px in KPIs and cards. */
export function PriceText({
  min,
  max,
  value,
  size = "md",
  className,
}: {
  min?: Paise | null;
  max?: Paise | null;
  value?: Paise;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const text = value !== undefined ? formatINR(value) : formatPriceRange(min ?? null, max ?? null);
  return (
    <span
      className={cn(
        "text-price font-semibold tracking-tight",
        size === "lg" ? "text-kpi" : size === "md" ? "text-[17px]" : "text-[14px]",
        className,
      )}
    >
      {text}
    </span>
  );
}

export function PerSqftText({ value, className }: { value: Paise; className?: string }) {
  return (
    <span className={cn("text-ink-muted text-[12px]", className)}>{formatPerSqft(value)}</span>
  );
}
