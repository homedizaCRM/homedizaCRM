"use client";
import { X } from "lucide-react";
import { Dialog as D } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/cn";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  closeLabel = "Close",
  ...props
}: React.ComponentProps<typeof D.Content> & {
  title: string;
  description?: string;
  closeLabel?: string;
}) {
  return (
    <D.Portal>
      <D.Overlay className="bg-brand-950/40 data-[state=open]:animate-in fixed inset-0 z-50 backdrop-blur-[2px]" />
      <D.Content
        className={cn(
          "glass-shine fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-[var(--radius-card)] p-6 focus:outline-none",
          className,
        )}
        {...props}
      >
        <div className="mb-4 pr-8">
          <D.Title className="text-brand-900 text-xl font-semibold tracking-tight">{title}</D.Title>
          {description ? (
            <D.Description className="text-ink-muted mt-1 text-[13px]">{description}</D.Description>
          ) : (
            <D.Description className="sr-only">{title}</D.Description>
          )}
        </div>
        {children}
        <D.Close
          className="text-ink-muted hover:bg-brand-50 hover:text-brand-900 absolute top-4 right-4 inline-flex size-10 items-center justify-center rounded-full"
          aria-label={closeLabel}
        >
          <X className="size-4" aria-hidden />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
