"use client";
import { Tabs as T } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/cn";

export const Tabs = T.Root;
export function TabsList({ className, ...p }: React.ComponentProps<typeof T.List>) {
  return <T.List className={cn("glass-inset inline-flex rounded-full p-1", className)} {...p} />;
}
export function TabsTrigger({ className, ...p }: React.ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        "text-ink-soft hover:text-brand-900 data-[state=active]:bg-brand-900 inline-flex h-9 min-w-20 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-colors duration-200 data-[state=active]:text-white data-[state=active]:shadow",
        className,
      )}
      {...p}
    />
  );
}
export const TabsContent = T.Content;
