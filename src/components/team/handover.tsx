"use client";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  LogOut,
  RotateCcw,
  UsersRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { returnHandoverAction, startHandoverAction } from "@/server/actions/handover";
import type { HandoverPageData } from "@/server/queries/handover";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { HANDOVER_SPLITS, NO_PROJECT, type HandoverKind, type HandoverSplit } from "@/lib/handover";

/** YYYY-MM-DD plus n days (calendar arithmetic, no clock). */
function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function Choice({
  name,
  value,
  checked,
  onChange,
  title,
  body,
  icon: Icon,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  body: string;
  icon?: typeof LogOut;
}) {
  return (
    <label
      className={cn(
        "glass-inset flex min-h-10 cursor-pointer items-start gap-2.5 rounded-xl p-3 text-[13px] transition-shadow",
        checked && "ring-brand-600 ring-2",
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="accent-brand-700 mt-0.5"
        data-testid={`${name}-${value}`}
      />
      <span>
        <span className="text-ink flex items-center gap-1.5 font-medium">
          {Icon ? <Icon className="text-brand-600 size-4" aria-hidden /> : null}
          {title}
        </span>
        <span className="text-ink-muted">{body}</span>
      </span>
    </label>
  );
}

/** The Team page's Handover tab. */
export function HandoverPanel({ data, today }: { data: HandoverPageData; today: string }) {
  const t = useTranslations("handover");
  const router = useRouter();
  const p = data.preview;
  return (
    <div className="space-y-6">
      <section
        className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
        aria-labelledby="handover-title"
      >
        <h2
          id="handover-title"
          className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
        >
          <UsersRound className="text-brand-600 size-5" aria-hidden />
          {t("title")}
        </h2>
        <p className="text-ink-soft mt-1 text-[14px]">{t("subtitle")}</p>
        <Field label={t("whose")} htmlFor="handover-from" className="mt-4 max-w-md">
          <Select
            id="handover-from"
            value={p?.fromUserId ?? ""}
            onChange={(e) =>
              router.push(
                e.target.value ? `/team?tab=handover&from=${e.target.value}` : "/team?tab=handover",
              )
            }
            data-testid="handover-from"
          >
            <option value="">{t("pickPerson")}</option>
            {data.people.map((x) => (
              <option key={x.userId} value={x.userId}>
                {t("personOption", { name: x.name, n: x.openLeads, left: x.active ? "no" : "yes" })}
              </option>
            ))}
          </Select>
        </Field>
        {p ? <HandoverForm key={p.fromUserId} p={p} today={today} /> : null}
      </section>
      <HandoverHistory recent={data.recent} />
    </div>
  );
}

function HandoverForm({
  p,
  today,
}: {
  p: NonNullable<HandoverPageData["preview"]>;
  today: string;
}) {
  const t = useTranslations("handover");
  const { run, pending, error, fieldErr } = useRun();
  const [kind, setKind] = useState<HandoverKind>(p.fromActive ? "leave" : "leaving");
  const [returnOn, setReturnOn] = useState(addDays(today, 7));
  const [split, setSplit] = useState<HandoverSplit>("even");
  const [one, setOne] = useState(p.takers[0]?.userId ?? "");
  const [many, setMany] = useState<string[]>([]);
  const [byProject, setByProject] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ leads: number; tasks: number; visits: number } | null>(null);
  const nameOf = (id: string) => p.takers.find((x) => x.userId === id)?.name ?? "";

  if (done)
    return (
      <div
        className="mt-5 flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 text-[14px] text-emerald-900"
        role="status"
        data-testid="handover-done"
      >
        <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
        <p>
          {kind === "leave"
            ? t("doneLeave", {
                ...done,
                name: p.fromName,
                date: formatDate(`${returnOn}T00:00:00+05:30`),
              })
            : t("doneLeaving", { ...done, name: p.fromName })}
        </p>
      </div>
    );

  if (p.onLeaveUntil)
    return (
      <p className="text-ink-soft mt-5 rounded-2xl bg-sky-50 p-4 text-[14px] text-sky-900">
        {t("alreadyOnLeave", { name: p.fromName, date: formatDate(p.onLeaveUntil) })}
      </p>
    );
  if (!p.counts.leads)
    return <p className="text-ink-muted mt-5 text-[14px]">{t("nothing", { name: p.fromName })}</p>;

  const tomorrow = addDays(today, 1);
  const submit = () =>
    run(async () => {
      const r = await startHandoverAction({
        fromUserId: p.fromUserId,
        kind,
        ...(kind === "leave" ? { returnOn } : {}),
        split,
        toUserIds: split === "one" ? (one ? [one] : []) : split === "even" ? many : [],
        byProject: split === "project" ? byProject : {},
      });
      if (r.ok) setDone(r.data);
      return r;
    });

  return (
    <div className="mt-5 space-y-5">
      <dl className="grid grid-cols-3 gap-2 sm:max-w-md" data-testid="handover-counts">
        {(["leads", "tasks", "visits"] as const).map((k) => (
          <div key={k} className="glass-inset rounded-2xl px-3 py-2.5">
            <dt className="text-ink-soft text-[12px]">{t(`counts.${k}`)}</dt>
            <dd className="text-brand-900 text-[22px] font-semibold tabular-nums">{p.counts[k]}</dd>
          </div>
        ))}
      </dl>

      <fieldset>
        <legend className="text-ink mb-2 text-[13px] font-medium">{t("why")}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {p.fromActive ? (
            <Choice
              name="handover-kind"
              value="leave"
              checked={kind === "leave"}
              onChange={() => setKind("leave")}
              title={t("kind.leave.title")}
              body={t("kind.leave.body")}
              icon={CalendarClock}
            />
          ) : null}
          <Choice
            name="handover-kind"
            value="leaving"
            checked={kind === "leaving"}
            onChange={() => setKind("leaving")}
            title={t("kind.leaving.title")}
            body={t("kind.leaving.body")}
            icon={LogOut}
          />
        </div>
        {kind === "leave" ? (
          <Field
            label={t("backOn")}
            htmlFor="handover-return"
            className="mt-3 max-w-56"
            error={fieldErr("returnOn")}
            hint={t("backOnHint")}
          >
            <Input
              id="handover-return"
              type="date"
              min={tomorrow}
              value={returnOn}
              onChange={(e) => setReturnOn(e.target.value)}
              data-testid="handover-return"
            />
          </Field>
        ) : null}
      </fieldset>

      <fieldset>
        <legend className="text-ink mb-2 text-[13px] font-medium">{t("splitTitle")}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {HANDOVER_SPLITS.map((s) => (
            <Choice
              key={s}
              name="handover-split"
              value={s}
              checked={split === s}
              onChange={() => setSplit(s)}
              title={t(`split.${s}.title`)}
              body={t(`split.${s}.body`)}
            />
          ))}
        </div>
      </fieldset>

      {split === "one" ? (
        <Field label={t("to")} htmlFor="handover-one" className="max-w-md">
          <Select
            id="handover-one"
            value={one}
            onChange={(e) => setOne(e.target.value)}
            data-testid="handover-one"
          >
            {p.takers.map((x) => (
              <option key={x.userId} value={x.userId}>
                {t("takerOption", { name: x.name, n: x.openLeads })}
              </option>
            ))}
          </Select>
        </Field>
      ) : split === "even" ? (
        <fieldset>
          <legend className="text-ink mb-2 text-[13px] font-medium">{t("toMany")}</legend>
          <div className="flex flex-wrap gap-2">
            {p.takers.map((x) => {
              const on = many.includes(x.userId);
              return (
                <button
                  key={x.userId}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setMany(on ? many.filter((u) => u !== x.userId) : [...many, x.userId])
                  }
                  className={cn(
                    "focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                    on
                      ? "bg-brand-900 border-brand-900 text-white"
                      : "border-line text-ink-soft hover:border-brand-200 bg-white",
                  )}
                  data-testid="handover-taker"
                >
                  {x.name}
                  <span className={cn("text-[12px]", on ? "text-mint" : "text-ink-muted")}>
                    {x.openLeads}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-ink-muted mt-1.5 text-[12px]">{t("evenHint")}</p>
        </fieldset>
      ) : (
        <div className="space-y-2" data-testid="handover-projects">
          {p.projects.map((pr) => (
            <div key={pr.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <span className="text-ink min-w-0 flex-1 text-[14px]">
                {pr.id === NO_PROJECT ? t("noProject") : pr.name}{" "}
                <span className="text-ink-muted text-[12px]">{t("leadsN", { n: pr.n })}</span>
              </span>
              <ArrowRight className="text-ink-muted hidden size-4 sm:block" aria-hidden />
              <Select
                aria-label={t("toFor", {
                  project: pr.id === NO_PROJECT ? t("noProject") : pr.name,
                })}
                value={byProject[pr.id] ?? ""}
                onChange={(e) => setByProject({ ...byProject, [pr.id]: e.target.value })}
                className="sm:max-w-64"
              >
                <option value="">{t("pickPerson")}</option>
                {p.takers.map((x) => (
                  <option key={x.userId} value={x.userId}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </div>
          ))}
        </div>
      )}

      <div className="border-line flex flex-wrap items-center gap-3 border-t pt-4">
        <Button disabled={pending} onClick={submit} data-testid="handover-submit">
          {t("submit", { n: p.counts.leads })}
        </Button>
        <p className="text-ink-muted text-[12px]">
          {split === "one" && one
            ? t("summaryOne", { name: nameOf(one) })
            : kind === "leave"
              ? t("summaryLeave")
              : t("summaryLeaving")}
        </p>
      </div>
      {error ? (
        <p className="text-[13px] text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const STATUS_TONE = { active: "sky", returned: "emerald", done: "neutral" } as const;

export function HandoverHistory({ recent }: { recent: HandoverPageData["recent"] }) {
  const t = useTranslations("handover");
  const { run, pending, error } = useRun();
  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
      aria-labelledby="handover-history"
    >
      <h2 id="handover-history" className="text-brand-900 text-xl font-semibold tracking-tight">
        {t("history")}
      </h2>
      {!recent.length ? (
        <p className="text-ink-muted mt-2 text-[14px]">{t("historyEmpty")}</p>
      ) : (
        <ul className="divide-line mt-3 divide-y">
          {recent.map((h) => (
            <li
              key={h.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3"
              data-testid="handover-row"
            >
              <div className="min-w-0">
                <p className="text-ink flex flex-wrap items-center gap-2 text-[14px] font-medium">
                  {t("rowTitle", { name: h.fromName, n: h.counts.leads })}
                  <StatusChip tone={STATUS_TONE[h.status]}>{t(`status.${h.status}`)}</StatusChip>
                </p>
                {h.to.length ? (
                  <p className="text-ink-soft mt-0.5 text-[13px]">
                    {h.to.map((x) => t("toPart", { name: x.name, n: x.n })).join(" · ")}
                  </p>
                ) : null}
                <p className="text-ink-muted mt-0.5 text-[12px]">
                  {h.kind === "leave"
                    ? h.status === "active"
                      ? t("rowLeave", { date: formatDate(h.returnAt!) })
                      : t("rowReturned", {
                          date: formatDate(h.returnedAt ?? h.returnAt!),
                          n: h.counts.returned ?? 0,
                        })
                    : t("rowLeaving")}
                  {" · "}
                  {t("rowBy", { name: h.byName, date: formatDate(h.createdAt) })}
                </p>
              </div>
              {h.status === "active" ? (
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => run(() => returnHandoverAction({ handoverId: h.id }))}
                  data-testid="handover-return-now"
                >
                  <RotateCcw aria-hidden />
                  {t("bringBack")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="mt-2 text-[13px] text-rose-700">{error}</p> : null}
    </section>
  );
}

/** For /design: the form with made-up people. */
export function HandoverSample() {
  return (
    <HandoverPanel
      today="2026-12-22"
      data={{
        people: [
          { userId: "u1", name: "Pooja Trivedi", active: true, openLeads: 14 },
          { userId: "u2", name: "Arjun Desai", active: true, openLeads: 9 },
        ],
        preview: {
          fromUserId: "u1",
          fromName: "Pooja Trivedi",
          fromActive: true,
          onLeaveUntil: null,
          counts: { leads: 14, tasks: 6, visits: 2 },
          projects: [
            { id: "p1", name: "Sabarmati Skyline", n: 9 },
            { id: NO_PROJECT, name: "", n: 5 },
          ],
          takers: [
            { userId: "u2", name: "Arjun Desai", openLeads: 9 },
            { userId: "u3", name: "Kavya Shah", openLeads: 12 },
          ],
        },
        recent: [
          {
            id: "h1",
            fromName: "Imran Sheikh",
            byName: "Nidhi Mehta",
            kind: "leave",
            split: "even",
            status: "returned",
            returnAt: new Date("2026-12-18T01:30:00Z"),
            returnedAt: new Date("2026-12-18T01:30:00Z"),
            counts: { leads: 8, tasks: 3, visits: 1, returned: 7 },
            createdAt: new Date("2026-12-14T05:00:00Z"),
            to: [
              { name: "Arjun Desai", n: 4 },
              { name: "Kavya Shah", n: 4 },
            ],
          },
        ],
      }}
    />
  );
}
