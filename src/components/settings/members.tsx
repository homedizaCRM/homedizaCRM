"use client";
import { MoreHorizontal, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Alert, Avatar } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  changeMemberRole,
  inviteMember,
  revokeInvite,
  setMemberStatus,
} from "@/server/actions/members";
import type { ActionResult } from "@/server/ops/errors";
import { fieldError } from "@/lib/action-client";
import { formatDate } from "@/lib/format";

type Role =
  | "owner"
  | "admin"
  | "sales_manager"
  | "sales_agent"
  | "telecaller"
  | "accounts"
  | "channel_partner";
type Member = {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: "active" | "disabled";
  teams: string[];
  isMe: boolean;
  joinedAt: Date;
};
type Invite = { id: string; email: string; role: Role; expiresAt: Date };

export function MembersPanel({
  members,
  invites,
  teams,
  assignable,
  canInvite,
  canManage,
}: {
  members: Member[];
  invites: Invite[];
  teams: { id: string; name: string }[];
  assignable: Role[];
  canInvite: boolean;
  canManage: boolean;
}) {
  const t = useTranslations("settings.members");
  const tr = useTranslations("roles");
  const te = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<ActionResult<unknown>>) =>
    start(async () => {
      const r = await fn();
      setError(
        r.ok
          ? null
          : r.error.code === "conflict" || r.error.code === "validation"
            ? r.error.message
            : te(r.error.code),
      );
      router.refresh();
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        {canInvite ? (
          <InviteDialog teams={teams} assignable={assignable} onDone={() => router.refresh()} />
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}

      <Table>
        <THead>
          <tr>
            <TH>{t("name")}</TH>
            <TH>{t("role")}</TH>
            <TH className="hidden md:table-cell">{t("teams")}</TH>
            <TH>{t("status")}</TH>
            <TH className="hidden md:table-cell">{t("joined")}</TH>
            {canManage ? (
              <TH className="w-14">
                <span className="sr-only">{t("actions")}</span>
              </TH>
            ) : null}
          </tr>
        </THead>
        <TBody>
          {members.map((m) => (
            <TR key={m.id}>
              <TD>
                <div className="flex items-center gap-3">
                  <Avatar name={m.name || m.email} />
                  <div className="min-w-0">
                    <div className="text-ink truncate font-medium">{m.name || m.email}</div>
                    <div className="text-ink-muted truncate text-[12px]">{m.email}</div>
                  </div>
                </div>
              </TD>
              <TD>{tr(m.role)}</TD>
              <TD className="text-ink-soft hidden text-[13px] md:table-cell">
                {m.teams.join(", ") || "—"}
              </TD>
              <TD>
                <StatusChip status={m.status}>{t(`statusLabel.${m.status}`)}</StatusChip>
              </TD>
              <TD className="text-ink-soft hidden text-[13px] md:table-cell">
                {formatDate(m.joinedAt)}
              </TD>
              {canManage ? (
                <TD>
                  {m.isMe ? null : (
                    <Menu>
                      <MenuTrigger
                        className="hover:bg-brand-50 inline-flex size-10 items-center justify-center rounded-full"
                        aria-label={`${t("actions")}: ${m.name || m.email}`}
                        disabled={pending}
                      >
                        <MoreHorizontal className="size-4" aria-hidden />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuLabel>{t("changeRole")}</MenuLabel>
                        {assignable.map((r) => (
                          <MenuItem
                            key={r}
                            disabled={r === m.role}
                            onSelect={() =>
                              run(() => changeMemberRole({ membershipId: m.id, role: r }))
                            }
                          >
                            {tr(r)}
                          </MenuItem>
                        ))}
                        <MenuSeparator />
                        <MenuItem
                          onSelect={() =>
                            run(() =>
                              setMemberStatus({
                                membershipId: m.id,
                                status: m.status === "active" ? "disabled" : "active",
                              }),
                            )
                          }
                        >
                          {m.status === "active" ? t("disable") : t("enable")}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  )}
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>

      {canInvite && invites.length > 0 ? (
        <section>
          <h3 className="text-brand-900 mb-3 text-[15px] font-semibold">{t("pending")}</h3>
          <ul className="surface-solid divide-line divide-y rounded-[var(--radius-card)]">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 truncate text-[14px]">{i.email}</span>
                <span className="text-ink-soft text-[13px]">{tr(i.role)}</span>
                <span className="text-ink-muted text-[12px]">
                  {t("expires", { date: formatDate(i.expiresAt) })}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => run(() => revokeInvite({ inviteId: i.id }))}
                >
                  {t("revoke")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function InviteDialog({
  teams,
  assignable,
  onDone,
}: {
  teams: { id: string; name: string }[];
  assignable: Role[];
  onDone: () => void;
}) {
  const t = useTranslations("settings.members");
  const tr = useTranslations("roles");
  const te = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setRes(null);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden /> {t("invite")}
        </Button>
      </DialogTrigger>
      <DialogContent title={t("inviteTitle")} description={t("inviteBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            start(async () => {
              const r = await inviteMember({
                email: String(f.get("email")),
                role: String(f.get("role")) as Role,
                teamId: (f.get("teamId") as string) || null,
              });
              setRes(r);
              if (r.ok) {
                setOpen(false);
                onDone();
              }
            });
          }}
        >
          <Field label={t("email")} htmlFor="invite-email" error={fieldError(res, "email")}>
            <Input
              id="invite-email"
              name="email"
              type="email"
              autoComplete="off"
              required
              placeholder="name@yourfirm.in"
            />
          </Field>
          <Field label={t("role")} htmlFor="invite-role">
            <Select id="invite-role" name="role" defaultValue="sales_agent">
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {tr(r)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("team")} htmlFor="invite-team">
            <Select id="invite-team" name="teamId" defaultValue="">
              <option value="">{t("noTeam")}</option>
              {teams.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          {res && !res.ok && !res.error.fieldErrors ? (
            <Alert tone="error">
              {res.error.code === "conflict" ? res.error.message : te(res.error.code)}
            </Alert>
          ) : null}
          <Button type="submit" loading={pending} className="w-full">
            {t("send")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
