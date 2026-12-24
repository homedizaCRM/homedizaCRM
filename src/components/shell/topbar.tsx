"use client";
import { hardNavigate } from "@/lib/navigate";
import { Building, Check, ChevronsUpDown, LogOut, Search, UserRound } from "lucide-react";
import Link from "next/link";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { Avatar, Kbd } from "@/components/ui/misc";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { switchTenant } from "@/server/actions/account";
import { CommandPalette, useCommandPalette } from "./command-palette";
import { NotificationBell } from "./notification-bell";

type Firm = { id: string; name: string; role: string };

export function TopBar({
  firms,
  currentTenantId,
  userName,
  roleLabel,
}: {
  firms: Firm[];
  currentTenantId: string;
  userName: string;
  roleLabel: string;
}) {
  const t = useTranslations("nav");
  const tSearch = useTranslations("search");
  const tRoles = useTranslations("roles");
  const [pending, start] = useTransition();
  const palette = useCommandPalette();
  const current = firms.find((f) => f.id === currentTenantId);

  return (
    <header className="glass-green sticky top-0 z-20 flex h-16 items-center gap-3 rounded-none border-x-0 border-t-0 px-4 text-white sm:px-6">
      <Menu>
        <MenuTrigger
          className="flex h-10 min-w-0 items-center gap-2 rounded-xl px-2 text-left hover:bg-white/10 lg:hidden"
          aria-label={t("switchFirm")}
        >
          <Building className="text-mint size-4" aria-hidden />
          <span className="max-w-36 truncate text-[14px] font-medium">{current?.name}</span>
          <ChevronsUpDown className="size-4 text-white/60" aria-hidden />
        </MenuTrigger>
        <FirmMenu
          firms={firms}
          currentTenantId={currentTenantId}
          pending={pending}
          onPick={(id) =>
            start(async () => {
              await switchTenant({ tenantId: id });
              hardNavigate("/today");
            })
          }
          label={t("yourFirms")}
          roleName={(r) => tRoles(r as never)}
        />
      </Menu>

      <button
        type="button"
        onClick={palette.open}
        className="ml-auto flex h-10 flex-1 items-center gap-2 rounded-xl bg-white/10 px-3 text-[14px] text-white/70 transition-colors hover:bg-white/15 hover:text-white sm:max-w-md lg:ml-0"
        aria-label={tSearch("open")}
      >
        <Search className="size-4" aria-hidden />
        <span className="hidden truncate sm:inline">{tSearch("placeholder")}</span>
        <span className="ml-auto hidden sm:inline">
          <Kbd>Ctrl K</Kbd>
        </span>
      </button>

      <div className="ml-auto flex items-center gap-2">
        <NotificationBell />
        <Menu>
          <MenuTrigger
            className="hidden h-10 items-center gap-2 rounded-xl px-3 hover:bg-white/10 lg:flex"
            aria-label={t("switchFirm")}
          >
            <Building className="text-mint size-4" aria-hidden />
            <span className="max-w-48 truncate text-[14px] font-medium">{current?.name}</span>
            <ChevronsUpDown className="size-4 text-white/60" aria-hidden />
          </MenuTrigger>
          <FirmMenu
            firms={firms}
            currentTenantId={currentTenantId}
            pending={pending}
            onPick={(id) =>
              start(async () => {
                await switchTenant({ tenantId: id });
                hardNavigate("/today");
              })
            }
            label={t("yourFirms")}
            roleName={(r) => tRoles(r as never)}
          />
        </Menu>
        <Menu>
          <MenuTrigger
            className="flex h-10 items-center gap-2 rounded-full pr-1 pl-1 hover:bg-white/10 sm:pr-3"
            aria-label={t("account")}
          >
            <Avatar name={userName} className="size-8" />
            <span className="hidden text-left sm:block">
              <span className="block max-w-32 truncate text-[13px] leading-tight font-medium">
                {userName}
              </span>
              <span className="text-mint/80 block text-[11px] leading-tight">{roleLabel}</span>
            </span>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>{userName}</MenuLabel>
            <MenuItem asChild>
              <Link href="/settings/security">
                <UserRound aria-hidden /> {t("profile")}
              </Link>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onSelect={async () => {
                // Loaded on demand: the auth client is only needed to sign out.
                const { authClient } = await import("@/lib/auth-client");
                await authClient.signOut();
                hardNavigate("/sign-in");
              }}
            >
              <LogOut aria-hidden /> {t("signOut")}
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <CommandPalette state={palette} />
    </header>
  );
}

function FirmMenu({
  firms,
  currentTenantId,
  onPick,
  pending,
  label,
  roleName,
}: {
  firms: Firm[];
  currentTenantId: string;
  onPick: (id: string) => void;
  pending: boolean;
  label: string;
  roleName: (r: string) => string;
}) {
  return (
    <MenuContent align="start">
      <MenuLabel>{label}</MenuLabel>
      {firms.map((f) => (
        <MenuItem
          key={f.id}
          disabled={pending}
          onSelect={() => f.id !== currentTenantId && onPick(f.id)}
        >
          <span className="flex-1">
            <span className="block">{f.name}</span>
            <span className="text-ink-muted block text-[12px]">{roleName(f.role)}</span>
          </span>
          {f.id === currentTenantId ? <Check className="!text-brand-600" aria-hidden /> : null}
        </MenuItem>
      ))}
    </MenuContent>
  );
}
