"use client";
import { Home } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { NAV, type NavKey } from "./nav-config";

export function Sidebar({
  allowed,
  firmName,
  badges = {},
}: {
  allowed: NavKey[];
  firmName: string;
  /** Unread counts by menu item (M29: the inbox). */
  badges?: Partial<Record<NavKey, number>>;
}) {
  const t = useTranslations("nav");
  const tApp = useTranslations("app");
  const path = usePathname();
  return (
    <aside className="glass-dark sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-y-0 border-l-0 px-4 py-5 text-white lg:flex">
      <Link href="/today" className="mb-8 flex items-center gap-2.5 rounded-xl px-2">
        <span className="bg-mint text-brand-950 inline-flex size-9 items-center justify-center rounded-xl">
          <Home className="size-5" aria-hidden />
        </span>
        <span>
          <span className="block text-[16px] font-semibold tracking-tight">{tApp("name")}</span>
          <span className="text-mint/80 block max-w-40 truncate text-[12px]">{firmName}</span>
        </span>
      </Link>
      <nav aria-label={t("main")} className="flex flex-1 flex-col gap-1">
        {NAV.filter((n) => allowed.includes(n.key)).map(({ key, href, icon: Icon }) => {
          const active = path === href || path.startsWith(`${href}/`);
          return (
            <Link
              key={key}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex h-11 items-center gap-3 rounded-xl px-3 text-[14px] font-medium transition-colors duration-200",
                active
                  ? "text-mint bg-white/10 shadow-[inset_0_0_0_1px_rgba(167,215,194,0.25)]"
                  : "hover:text-mint text-white/75 hover:bg-white/5",
              )}
            >
              <Icon
                className={cn(
                  "size-[18px]",
                  active ? "text-mint" : "group-hover:text-mint text-white/60",
                )}
                aria-hidden
              />
              <span className="flex-1">{t(key)}</span>
              {badges[key] ? (
                <span
                  className="bg-mint text-brand-950 min-w-6 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold"
                  aria-label={t("unread", { count: badges[key] })}
                >
                  {badges[key] > 99 ? "99+" : badges[key]}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
      <p className="px-2 text-[11px] text-white/40">{tApp("tagline")}</p>
    </aside>
  );
}

export function MobileNav({
  allowed,
  moreBadge = false,
}: {
  allowed: NavKey[];
  moreBadge?: boolean;
}) {
  const t = useTranslations("nav");
  const path = usePathname();
  const items = NAV.filter(
    (n) => ["today", "leads", "inventory", "visits"].includes(n.key) && allowed.includes(n.key),
  );
  const moreActive = !items.some((n) => path === n.href || path.startsWith(`${n.href}/`));
  return (
    <nav
      aria-label={t("main")}
      className="glass-dark fixed inset-x-0 bottom-0 z-30 flex border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {items.map(({ key, href, icon: Icon }) => {
        const active = path === href || path.startsWith(`${href}/`);
        return (
          <Link
            key={key}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
              active ? "text-mint" : "text-white/70",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {t(key)}
          </Link>
        );
      })}
      <Link
        href="/more"
        aria-current={moreActive && path === "/more" ? "page" : undefined}
        className={cn(
          "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
          path === "/more" ? "text-mint" : "text-white/70",
        )}
      >
        <span className="relative flex size-5 items-center justify-center gap-0.5" aria-hidden>
          <span className="size-1 rounded-full bg-current" />
          <span className="size-1 rounded-full bg-current" />
          <span className="size-1 rounded-full bg-current" />
          {moreBadge ? (
            <span className="bg-mint absolute -top-1 -right-1.5 size-2 rounded-full" />
          ) : null}
        </span>
        {moreBadge ? <span className="sr-only">{t("moreUnread")}</span> : null}
        {t("more")}
      </Link>
    </nav>
  );
}
