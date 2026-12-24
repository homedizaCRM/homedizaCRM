import type * as React from "react";
import { cn } from "@/lib/cn";

/** Solid surface on purpose: no blur on long tables. */
export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="surface-solid relative overflow-x-auto rounded-[var(--radius-card)]">
      <table className={cn("w-full border-collapse text-left text-[14px]", className)} {...props} />
    </div>
  );
}
export const THead = (p: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className="bg-brand-50/60 text-ink-muted text-[12px] tracking-wide uppercase" {...p} />
);
export const TBody = (p: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <tbody className="divide-line divide-y" {...p} />
);
export const TR = ({ className, ...p }: React.HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={cn("hover:bg-brand-50/40 transition-colors", className)} {...p} />
);
export const TH = ({ className, ...p }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
  <th scope="col" className={cn("px-4 py-3 font-medium", className)} {...p} />
);
export const TD = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn("text-ink px-4 py-3 align-middle", className)} {...p} />
);
