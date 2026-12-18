"use client";
import { Switch as S } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/cn";

export function Switch({ className, ...p }: React.ComponentProps<typeof S.Root>) {
  return (
    <S.Root
      className={cn(
        "bg-line data-[state=checked]:bg-brand-600 relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...p}
    >
      <S.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-200 data-[state=checked]:translate-x-[22px]" />
    </S.Root>
  );
}
