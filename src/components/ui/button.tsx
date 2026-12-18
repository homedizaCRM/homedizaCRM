import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/cn";

export const buttonVariants = cva(
  "press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] font-medium transition-colors duration-200 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-brand-900 text-white shadow-[0_10px_24px_-14px_rgba(4,28,24,0.7)] hover:bg-brand-800",
        secondary: "glass-inset text-brand-900 hover:bg-white",
        outline: "border border-line bg-white text-ink hover:border-brand-200 hover:bg-brand-50",
        ghost: "text-ink-soft hover:bg-brand-50 hover:text-brand-900",
        danger: "bg-rose-600 text-white hover:bg-rose-700",
        whatsapp: "bg-whatsapp text-white hover:brightness-95",
        onDark: "bg-white/10 text-white hover:bg-white/15 hover:text-mint",
      },
      size: {
        sm: "h-9 px-3 text-[13px]",
        md: "h-10 px-4 text-[14px]",
        lg: "h-12 px-6 text-[15px]",
        icon: "size-10",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean };

export function Button({
  className,
  variant,
  size,
  asChild,
  loading,
  children,
  disabled,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading ? (
            <span
              className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
              aria-hidden
            />
          ) : null}
          {children}
        </>
      )}
    </Comp>
  );
}
