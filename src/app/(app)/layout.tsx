import { Suspense } from "react";
import { ActiveTabScroller } from "@/components/shell/active-tab-scroller";
import { getTranslations } from "next-intl/server";
import { BillingBanner } from "@/components/shell/billing-banner";
import { MobileNav, Sidebar } from "@/components/shell/sidebar";
import { TopBar } from "@/components/shell/topbar";
import type { NavKey } from "@/components/shell/nav-config";
import { getTenantContext, getUserContext, listMyTenants } from "@/server/context";
import { load } from "@/server/ops/page";
import {
  can,
  canSeeAdRoi,
  canSeeFirmOverview,
  canUseCallQueue,
  canUseInbox,
  type PolicySubject,
  canSeeExpenses,
} from "@/server/policy";
import { inboxUnreadQuery } from "@/server/queries/wa-inbox";

export const dynamic = "force-dynamic";

function allowedNav(s: PolicySubject): NavKey[] {
  const out: NavKey[] = ["today"];
  if (canSeeFirmOverview(s)) out.push("overview");
  if (can(s, "lead.read") || can(s, "channel.lead.register")) out.push("leads");
  if (canUseInbox(s)) out.push("inbox");
  if (canUseCallQueue(s)) out.push("calls");
  if (can(s, "inventory.read")) out.push("inventory");
  if (can(s, "visit.read")) out.push("visits");
  if (can(s, "booking.read")) out.push("bookings");
  if (can(s, "target.read")) out.push("team");
  if (can(s, "campaign.manage") || can(s, "adspend.manage") || canSeeAdRoi(s))
    out.push("campaigns");
  // M47: the firm's money pages.
  if (can(s, "finance.read") || canSeeExpenses(s)) out.push("finance");
  if (can(s, "report.read")) out.push("reports");
  if (
    can(s, "settings.read") ||
    can(s, "user.read") ||
    can(s, "audit.read") ||
    can(s, "billing.manage")
  )
    out.push("settings");
  return out;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await load(() => getUserContext({ allowPendingMfa: true }));
  // The firm switcher list doesn't depend on the firm, so fetch it alongside the context.
  const [ctx, firms, t] = await Promise.all([
    load(() => getTenantContext()),
    listMyTenants(user.userId),
    getTranslations(),
  ]);
  const allowed = allowedNav(ctx);
  // M29: chats with unread buyer messages, for the Inbox badge.
  const inboxUnread = allowed.includes("inbox") ? await load(() => inboxUnreadQuery.run({})) : 0;
  return (
    <div className="app-backdrop flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-xl focus:bg-white focus:px-4 focus:py-2"
      >
        {t("nav.skipToContent")}
      </a>
      <Sidebar allowed={allowed} firmName={ctx.tenant.name} badges={{ inbox: inboxUnread }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          firms={firms}
          currentTenantId={ctx.tenantId}
          userName={ctx.userName || ctx.email}
          roleLabel={t(`roles.${ctx.role}`)}
        />
        <BillingBanner state={ctx.billing} canManage={can(ctx, "billing.manage")} />
        <main
          id="main"
          className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-12"
        >
          {children}
        </main>
        <Suspense fallback={null}>
          <ActiveTabScroller />
        </Suspense>
      </div>
      <MobileNav allowed={allowed} moreBadge={inboxUnread > 0} />
    </div>
  );
}
