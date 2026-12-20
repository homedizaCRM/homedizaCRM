"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

export type SettingsKey =
  | "firm"
  | "members"
  | "teams"
  | "roles"
  | "pipeline"
  | "customFields"
  | "sources"
  | "routing"
  | "whatsapp"
  | "workflows"
  | "partners"
  | "buyers"
  | "security"
  | "privacy"
  | "billing"
  | "audit";
const HREF: Record<SettingsKey, string> = {
  firm: "/settings",
  members: "/settings/members",
  teams: "/settings/teams",
  roles: "/settings/roles",
  pipeline: "/settings/pipeline",
  customFields: "/settings/custom-fields",
  sources: "/settings/sources",
  routing: "/settings/routing",
  whatsapp: "/settings/whatsapp",
  workflows: "/settings/workflows",
  partners: "/settings/partners",
  buyers: "/settings/buyers",
  security: "/settings/security",
  privacy: "/settings/privacy",
  billing: "/settings/billing",
  audit: "/settings/audit",
};

export function SettingsNav({ items }: { items: SettingsKey[] }) {
  const t = useTranslations("settings.nav");
  const path = usePathname();
  return (
    <nav aria-label={t("firm")} className="-mx-4 mb-6 overflow-x-auto px-4">
      <ul className="glass-inset inline-flex min-w-max gap-1 rounded-full p-1">
        {items.map((k) => {
          const active = path === HREF[k] || (k === "workflows" && path.startsWith(`${HREF[k]}/`));
          return (
            <li key={k}>
              <Link
                href={HREF[k]}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 items-center rounded-full px-4 text-[13px] font-medium transition-colors duration-200",
                  active ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
                )}
              >
                {t(k)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
