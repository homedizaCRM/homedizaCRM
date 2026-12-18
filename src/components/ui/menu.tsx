"use client";
import { DropdownMenu as M } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/cn";

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuContent({ className, ...p }: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={8}
        className={cn("glass-shine z-50 min-w-56 rounded-[16px] p-1.5", className)}
        {...p}
      />
    </M.Portal>
  );
}
export function MenuItem({ className, ...p }: React.ComponentProps<typeof M.Item>) {
  return (
    <M.Item
      className={cn(
        "text-ink data-[highlighted]:bg-brand-50 data-[highlighted]:text-brand-900 [&_svg]:text-ink-muted flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-[14px] outline-none select-none [&_svg]:size-4",
        className,
      )}
      {...p}
    />
  );
}
export const MenuLabel = ({ className, ...p }: React.ComponentProps<typeof M.Label>) => (
  <M.Label
    className={cn(
      "text-ink-muted px-3 py-2 text-[11px] font-medium tracking-wide uppercase",
      className,
    )}
    {...p}
  />
);
export const MenuSeparator = () => <M.Separator className="bg-line my-1 h-px" />;
