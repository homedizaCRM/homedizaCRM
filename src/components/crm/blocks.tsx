import type { LucideIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/cn";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? (
          <p className="text-brand-600 mb-1 text-[12px] font-medium tracking-wider uppercase">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-brand-900 text-2xl font-semibold tracking-tight sm:text-[28px]">
          {title}
        </h1>
        {description ? (
          <p className="text-ink-muted mt-1 max-w-2xl text-[14px]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn("glass-shine lift rounded-[var(--radius-card)] p-5", className)}>
      <div className="flex items-center justify-between">
        <p className="text-ink-muted text-[13px] font-medium">{label}</p>
        {Icon ? (
          <span className="bg-brand-50 text-brand-700 inline-flex size-9 items-center justify-center rounded-full">
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <p className="text-kpi text-brand-900 mt-2 font-semibold tracking-tight">{value}</p>
      {hint ? <p className="text-ink-muted mt-1 text-[12px]">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "glass-shine flex flex-col items-center rounded-[var(--radius-card)] px-6 py-12 text-center",
        className,
      )}
    >
      <span className="from-brand-50 to-brand-200 text-brand-800 mb-4 inline-flex size-14 items-center justify-center rounded-full bg-gradient-to-br">
        <Icon className="size-6" aria-hidden />
      </span>
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{title}</h2>
      {body ? <p className="text-ink-muted mt-2 max-w-md text-[14px]">{body}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function SectionTitle({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2 className={cn("text-brand-900 text-xl font-semibold tracking-tight", className)}>
      {children}
    </h2>
  );
}
