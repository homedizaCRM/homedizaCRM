"use client";
import { Plus, Trash2, UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert, Avatar } from "@/components/ui/misc";
import { createTeam, deleteTeam, setTeamMembers, updateTeam } from "@/server/actions/teams";
import type { ActionResult } from "@/server/ops/errors";

type Person = { userId: string; name: string };
type Team = {
  id: string;
  name: string;
  managerUserId: string | null;
  managerName: string | null;
  members: Person[];
};

export function TeamsPanel({
  teams,
  people,
  canManage,
}: {
  teams: Team[];
  people: Person[];
  canManage: boolean;
}) {
  const t = useTranslations("settings.teams");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error.code === "conflict" ? r.error.message : te(r.error.code));
      if (r.ok) after?.();
      router.refresh();
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        {canManage ? (
          <TeamDialog
            trigger={
              <Button>
                <Plus aria-hidden /> {t("new")}
              </Button>
            }
            title={t("new")}
            people={people}
            pending={pending}
            onSubmit={(v, close) => run(() => createTeam(v), close)}
          />
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {teams.length === 0 ? (
        <EmptyState icon={UsersRound} title={t("title")} body={t("empty")} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {teams.map((team) => (
            <Card key={team.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-brand-900 text-[17px] font-semibold">{team.name}</h3>
                  <p className="text-ink-muted text-[13px]">
                    {t("manager")}: {team.managerName ?? t("noManager")}
                  </p>
                </div>
                {canManage ? (
                  <div className="flex gap-1">
                    <TeamDialog
                      trigger={
                        <Button size="sm" variant="secondary">
                          {tc("edit")}
                        </Button>
                      }
                      title={team.name}
                      people={people}
                      pending={pending}
                      initial={team}
                      onSubmit={(v, close) =>
                        run(async () => {
                          const r = await updateTeam({ teamId: team.id, ...v });
                          if (!r.ok) return r;
                          return setTeamMembers({ teamId: team.id, userIds: v.memberIds });
                        }, close)
                      }
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`${tc("delete")} ${team.name}`}
                      disabled={pending}
                      onClick={() =>
                        confirm(t("deleteConfirm")) && run(() => deleteTeam({ teamId: team.id }))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </div>
              <p className="text-ink-muted mt-4 mb-2 text-[12px] font-medium tracking-wide uppercase">
                {t("members")}
              </p>
              <ul className="flex flex-wrap gap-2">
                {team.members.length === 0 ? (
                  <li className="text-ink-muted text-[13px]">—</li>
                ) : null}
                {team.members.map((m) => (
                  <li
                    key={m.userId}
                    className="glass-inset flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-[13px]"
                  >
                    <Avatar name={m.name} className="size-7 text-[11px]" /> {m.name}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function TeamDialog({
  trigger,
  title,
  people,
  initial,
  pending,
  onSubmit,
}: {
  trigger: React.ReactNode;
  title: string;
  people: Person[];
  initial?: Team;
  pending: boolean;
  onSubmit: (
    v: { name: string; managerUserId: string | null; memberIds: string[] },
    close: () => void,
  ) => void;
}) {
  const t = useTranslations("settings.teams");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            onSubmit(
              {
                name: String(f.get("name")),
                managerUserId: (f.get("manager") as string) || null,
                memberIds: f.getAll("members").map(String),
              },
              () => setOpen(false),
            );
          }}
        >
          <Field label={t("name")} htmlFor="team-name">
            <Input id="team-name" name="name" defaultValue={initial?.name} required minLength={2} />
          </Field>
          <Field label={t("manager")} htmlFor="team-manager">
            <Select id="team-manager" name="manager" defaultValue={initial?.managerUserId ?? ""}>
              <option value="">{t("noManager")}</option>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {initial ? (
            <fieldset>
              <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
                {t("members")}
              </legend>
              <div className="glass-inset max-h-56 space-y-1 overflow-y-auto rounded-[var(--radius-control)] p-2">
                {people.map((p) => (
                  <label
                    key={p.userId}
                    className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-[14px] hover:bg-white/70"
                  >
                    <input
                      type="checkbox"
                      name="members"
                      value={p.userId}
                      defaultChecked={initial.members.some((m) => m.userId === p.userId)}
                      className="accent-brand-700 size-4"
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <Button type="submit" loading={pending} className="w-full">
            {tc("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
