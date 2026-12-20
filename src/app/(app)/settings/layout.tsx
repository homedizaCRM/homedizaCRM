import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { SettingsNav, type SettingsKey } from "@/components/settings/settings-nav";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await load(() => getTenantContext());
  const t = await getTranslations("settings");
  const items: SettingsKey[] = [];
  if (can(ctx, "settings.read")) items.push("firm");
  if (can(ctx, "user.read")) items.push("members", "teams");
  if (can(ctx, "role.manage")) items.push("roles");
  if (can(ctx, "settings.read"))
    items.push("pipeline", "customFields", "sources", "routing", "whatsapp");
  if (can(ctx, "workflow.manage")) items.push("workflows");
  if (can(ctx, "channel.manage")) items.push("partners");
  if (can(ctx, "settings.manage")) items.push("buyers");
  items.push("security");
  if (can(ctx, "settings.read")) items.push("privacy");
  if (can(ctx, "billing.manage")) items.push("billing");
  if (can(ctx, "audit.read")) items.push("audit");
  return (
    <>
      <PageHeader title={t("title")} description={ctx.tenant.name} />
      <SettingsNav items={items} />
      {children}
    </>
  );
}
