"use client";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { TagInput, ToggleGroup } from "@/components/leads/bits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  createRule,
  deleteRule,
  moveRule,
  updateRoutingSettings,
  updateRule,
} from "@/server/actions/inbound";
import type { ActionResult } from "@/server/ops/errors";
import {
  INBOUND_CHANNELS,
  LEAD_SOURCES,
  ROUTING_STRATEGIES,
  type InboundChannel,
  type LeadSource,
  type RoutingStrategy,
} from "@/lib/lead-options";

type Rule = {
  id: string;
  name: string;
  active: boolean;
  match: {
    channels: InboundChannel[];
    sources: LeadSource[];
    sourceIds: string[];
    projectIds: string[];
    localities: string[];
  };
  strategy: RoutingStrategy;
  assigneeIds: string[];
  teamId: string | null;
};

type Opt = { id: string; name: string };

export type RoutingData = {
  rules: Rule[];
  settings: {
    stickyOwner: boolean;
    fallbackOwnerId: string | null;
    firstResponseMinutes: number;
    workdayStart: string;
    workdayEnd: string;
  };
  members: { userId: string; name: string; role: string }[];
  teams: Opt[];
  projects: Opt[];
  sources: (Opt & { channel: InboundChannel })[];
  canManage: boolean;
};

function useRunner() {
  const te = useTranslations("errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error.code === "validation" ? r.error.message : te(r.error.code));
      if (r.ok) after?.();
      router.refresh();
    });
  return { pending, error, run };
}

export function RoutingPanel({ data }: { data: RoutingData }) {
  const t = useTranslations("routing");
  const ti = useTranslations("inbound");
  const tl = useTranslations("leads.sources");
  const tc = useTranslations("common");
  const { pending, error, run } = useRunner();
  const names = new Map<string, string>([
    ...data.members.map((m) => [m.userId, m.name] as [string, string]),
    ...data.projects.map((p) => [p.id, p.name] as [string, string]),
    ...data.sources.map((s) => [s.id, s.name] as [string, string]),
  ]);
  const teamName = (id: string | null) => data.teams.find((x) => x.id === id)?.name;

  return (
    <div className="space-y-6">
      <div className="max-w-2xl">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted text-[13px]">{t("body")}</p>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}

      <BasicsCard data={data} />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-brand-900 text-[17px] font-semibold tracking-tight">{t("rules")}</h3>
          {data.canManage ? (
            <RuleDialog
              data={data}
              trigger={
                <Button>
                  <Plus aria-hidden /> {t("addRule")}
                </Button>
              }
            />
          ) : null}
        </div>
        {data.rules.length === 0 ? (
          <Card className="p-5 text-[14px]">{t("empty")}</Card>
        ) : (
          <ol className="space-y-3">
            {data.rules.map((r, i) => {
              const conds = [
                ...r.match.channels.map((c) => ti(`channels.${c}`)),
                ...r.match.sources.map((s) => tl(s)),
                ...r.match.sourceIds.map((id) => names.get(id) ?? "?"),
                ...r.match.projectIds.map((id) => names.get(id) ?? "?"),
                ...r.match.localities,
              ];
              const who = [
                ...r.assigneeIds.map((id) => names.get(id) ?? "?"),
                ...(r.teamId ? [t("summary.team", { name: teamName(r.teamId) ?? "?" })] : []),
              ];
              return (
                <li key={r.id}>
                  <Card className="flex flex-wrap items-center gap-4 p-4">
                    <span className="bg-brand-900 grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-semibold text-white">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-brand-900 font-semibold">{r.name}</p>
                        <StatusChip tone={r.active ? "emerald" : "neutral"}>
                          {r.active ? t("active") : t("inactive")}
                        </StatusChip>
                      </div>
                      <p className="text-ink-soft text-[13px]">
                        {conds.length ? conds.join(" · ") : t("anyLead")} → {who.join(", ")} (
                        {t(`strategy.${r.strategy}`)})
                      </p>
                    </div>
                    {data.canManage ? (
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${tc("previous")} ${r.name}`}
                          disabled={pending || i === 0}
                          onClick={() => run(() => moveRule({ ruleId: r.id, direction: "up" }))}
                        >
                          <ArrowUp aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${tc("next")} ${r.name}`}
                          disabled={pending || i === data.rules.length - 1}
                          onClick={() => run(() => moveRule({ ruleId: r.id, direction: "down" }))}
                        >
                          <ArrowDown aria-hidden />
                        </Button>
                        <RuleDialog
                          data={data}
                          rule={r}
                          trigger={
                            <Button variant="outline" size="sm">
                              {tc("edit")}
                            </Button>
                          }
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${tc("delete")} ${r.name}`}
                          disabled={pending}
                          onClick={() => {
                            if (confirm(t("deleteConfirm")))
                              run(() => deleteRule({ ruleId: r.id }));
                          }}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

function BasicsCard({ data }: { data: RoutingData }) {
  const t = useTranslations("routing");
  const tc = useTranslations("common");
  const { pending, error, run } = useRunner();
  const [v, setV] = useState(data.settings);
  const [saved, setSaved] = useState(false);
  const dis = !data.canManage;
  return (
    <Card className="p-5">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => updateRoutingSettings(v),
            () => setSaved(true),
          );
        }}
      >
        <h3 className="text-brand-900 text-[17px] font-semibold tracking-tight">
          {t("settingsTitle")}
        </h3>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {saved ? <Alert tone="success">{tc("saved")}</Alert> : null}
        <label className="flex items-start gap-3 text-[14px]">
          <Switch
            checked={v.stickyOwner}
            disabled={dis}
            onCheckedChange={(c) => setV({ ...v, stickyOwner: c })}
            aria-label={t("sticky")}
          />
          <span>
            {t("sticky")}
            <span className="text-ink-muted block text-[12px]">{t("stickyHelp")}</span>
          </span>
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("fallback")} htmlFor="rt-fallback">
            <Select
              id="rt-fallback"
              disabled={dis}
              value={v.fallbackOwnerId ?? ""}
              onChange={(e) => setV({ ...v, fallbackOwnerId: e.target.value || null })}
            >
              <option value="">{t("fallbackNone")}</option>
              {data.members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`${t("sla")} (${t("minutes")})`} htmlFor="rt-sla">
            <Input
              id="rt-sla"
              type="number"
              min={1}
              max={1440}
              disabled={dis}
              value={v.firstResponseMinutes}
              onChange={(e) => setV({ ...v, firstResponseMinutes: Number(e.target.value) })}
            />
          </Field>
        </div>
        <fieldset>
          <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("workday")}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("from")} htmlFor="rt-start">
              <Input
                id="rt-start"
                type="time"
                disabled={dis}
                value={v.workdayStart}
                onChange={(e) => setV({ ...v, workdayStart: e.target.value })}
              />
            </Field>
            <Field label={t("to")} htmlFor="rt-end">
              <Input
                id="rt-end"
                type="time"
                disabled={dis}
                value={v.workdayEnd}
                onChange={(e) => setV({ ...v, workdayEnd: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-ink-muted mt-1 text-[12px]">{t("workdayHelp")}</p>
        </fieldset>
        {data.canManage ? (
          <div className="flex justify-end">
            <Button type="submit" loading={pending}>
              {tc("save")}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

function RuleDialog({
  data,
  rule,
  trigger,
}: {
  data: RoutingData;
  rule?: Rule;
  trigger: React.ReactNode;
}) {
  const t = useTranslations("routing");
  const ti = useTranslations("inbound");
  const tl = useTranslations("leads.sources");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const blank: Omit<Rule, "id"> = {
    name: "",
    active: true,
    match: { channels: [], sources: [], sourceIds: [], projectIds: [], localities: [] },
    strategy: "round_robin",
    assigneeIds: [],
    teamId: null,
  };
  const [v, setV] = useState<Omit<Rule, "id">>(rule ?? blank);
  const m = (k: keyof Rule["match"], val: string[]) =>
    setV({ ...v, match: { ...v.match, [k]: val } });
  const { pending, error, run } = useRunner();
  const id = rule?.id ?? "new";
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setV(rule ?? blank);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        title={rule ? t("editRule") : t("addRule")}
        closeLabel={tc("close")}
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => (rule ? updateRule({ ruleId: rule.id, ...v }) : createRule(v)),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("ruleName")} htmlFor={`rn-${id}`}>
            <Input
              id={`rn-${id}`}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
              required
              minLength={2}
              maxLength={60}
            />
          </Field>
          <fieldset className="glass-inset space-y-4 rounded-2xl p-4">
            <legend className="text-brand-900 px-1 text-[14px] font-semibold">{t("when")}</legend>
            <div>
              <p className="text-ink-soft mb-2 text-[13px]">{t("matchChannels")}</p>
              <ToggleGroup
                name="channels"
                label={t("matchChannels")}
                options={INBOUND_CHANNELS}
                value={v.match.channels}
                onChange={(x) => m("channels", x)}
                render={(c) => ti(`channels.${c}`)}
              />
            </div>
            <div>
              <p className="text-ink-soft mb-2 text-[13px]">{t("matchSources")}</p>
              <ToggleGroup
                name="sources"
                label={t("matchSources")}
                options={LEAD_SOURCES}
                value={v.match.sources}
                onChange={(x) => m("sources", x)}
                render={(s) => tl(s)}
              />
            </div>
            {data.sources.length ? (
              <div>
                <p className="text-ink-soft mb-2 text-[13px]">{t("matchSourceIds")}</p>
                <ToggleGroup
                  name="sourceIds"
                  label={t("matchSourceIds")}
                  options={data.sources.map((s) => s.id)}
                  value={v.match.sourceIds}
                  onChange={(x) => m("sourceIds", x)}
                  render={(id) => data.sources.find((s) => s.id === id)?.name ?? id}
                />
              </div>
            ) : null}
            {data.projects.length ? (
              <div>
                <p className="text-ink-soft mb-2 text-[13px]">{t("matchProjects")}</p>
                <ToggleGroup
                  name="projectIds"
                  label={t("matchProjects")}
                  options={data.projects.map((p) => p.id)}
                  value={v.match.projectIds}
                  onChange={(x) => m("projectIds", x)}
                  render={(id) => data.projects.find((p) => p.id === id)?.name ?? id}
                />
              </div>
            ) : null}
            <Field label={t("matchLocalities")} htmlFor={`loc-${id}`} hint={t("localitiesHint")}>
              <TagInput
                id={`loc-${id}`}
                value={v.match.localities}
                onChange={(x) => m("localities", x)}
                max={30}
              />
            </Field>
          </fieldset>
          <fieldset className="glass-inset space-y-4 rounded-2xl p-4">
            <legend className="text-brand-900 px-1 text-[14px] font-semibold">{t("assign")}</legend>
            <div>
              <p className="text-ink-soft mb-2 text-[13px]">{t("people")}</p>
              <ToggleGroup
                name="assignees"
                label={t("people")}
                options={data.members.map((x) => x.userId)}
                value={v.assigneeIds}
                onChange={(x) => setV({ ...v, assigneeIds: x })}
                render={(id) => data.members.find((x) => x.userId === id)?.name ?? id}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("team")} htmlFor={`tm-${id}`}>
                <Select
                  id={`tm-${id}`}
                  value={v.teamId ?? ""}
                  onChange={(e) => setV({ ...v, teamId: e.target.value || null })}
                >
                  <option value="">{t("noTeam")}</option>
                  {data.teams.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="" htmlFor={`st-${id}`}>
                <Select
                  id={`st-${id}`}
                  aria-label={t("assign")}
                  value={v.strategy}
                  onChange={(e) => setV({ ...v, strategy: e.target.value as RoutingStrategy })}
                >
                  {ROUTING_STRATEGIES.map((s) => (
                    <option key={s} value={s}>
                      {t(`strategy.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </fieldset>
          <label className="flex items-center gap-3 text-[14px]">
            <Switch
              checked={v.active}
              onCheckedChange={(c) => setV({ ...v, active: c })}
              aria-label={t("active")}
            />
            {t("active")}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
