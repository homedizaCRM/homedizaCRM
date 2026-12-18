import type * as React from "react";
import { cn } from "@/lib/cn";

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "from-brand-100 to-brand-200 text-brand-900 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[13px] font-semibold",
        className,
      )}
    >
      {initials}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("bg-brand-100/70 animate-pulse rounded-[var(--radius-control)]", className)}
      aria-hidden
    />
  );
}

export function Alert({
  tone = "info",
  children,
  className,
}: {
  tone?: "info" | "error" | "success";
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    error: "border-rose-200 bg-rose-50 text-rose-900",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-[var(--radius-control)] border px-3.5 py-2.5 text-[14px]",
        tones[tone],
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="border-line text-ink-muted rounded-md border bg-white px-1.5 py-0.5 font-sans text-[11px]">
      {children}
    </kbd>
  );
}
