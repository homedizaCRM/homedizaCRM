import {
  BarChart3,
  ChevronRight,
  Gauge,
  Handshake,
  Megaphone,
  MessageCircle,
  Palette,
  PhoneCall,
  Settings,
  Trophy,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import {
  can,
  canSeeAdRoi,
  canSeeFirmOverview,
  canUseCallQueue,
  canUseInbox,
} from "@/server/policy";
import { env } from "@/server/env";

export const metadata = { title: "More" };

export default async function MorePage() {
  const ctx = await load(() => getTenantContext());
  const t = await getTranslations("nav");
  const items = [
    canSeeFirmOverview(ctx) && { href: "/overview", label: t("overview"), icon: Gauge },
    canUseInbox(ctx) && { href: "/inbox", label: t("inbox"), icon: MessageCircle },
    canUseCallQueue(ctx) && { href: "/calls", label: t("calls"), icon: PhoneCall },
    can(ctx, "booking.read") && { href: "/bookings", label: t("bookings"), icon: Handshake },
    can(ctx, "target.read") && { href: "/team", label: t("team"), icon: Trophy },
    (can(ctx, "campaign.manage") || can(ctx, "adspend.manage") || canSeeAdRoi(ctx)) && {
      href: "/campaigns",
      label: t("campaigns"),
      icon: Megaphone,
    },
    can(ctx, "report.read") && { href: "/reports", label: t("reports"), icon: BarChart3 },
    (can(ctx, "settings.read") || can(ctx, "user.read")) && {
      href: "/settings",
      label: t("settings"),
      icon: Settings,
    },
    { href: "/settings/security", label: t("profile"), icon: UserRound },
    // The design reference is for the people building HomedizaCRM, not for customer firms.
    ["development", "test"].includes(env().APP_ENV) && {
      href: "/design",
      label: t("design"),
      icon: Palette,
    },
  ].filter(Boolean) as { href: string; label: string; icon: typeof Settings }[];
  return (
    <>
      <PageHeader title={t("more")} />
      <ul className="glass-shine divide-line/70 divide-y overflow-hidden rounded-[var(--radius-card)]">
        {items.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className="text-ink hover:bg-brand-50/60 flex min-h-14 items-center gap-3 px-5 text-[15px]"
            >
              <Icon className="text-brand-700 size-5" aria-hidden />
              <span className="flex-1">{label}</span>
              <ChevronRight className="text-ink-muted size-4" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
