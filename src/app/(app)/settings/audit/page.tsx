import { ChevronLeft, ChevronRight, ScrollText } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/crm/blocks";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { load } from "@/server/ops/page";
import { listAuditEvents, listMembers } from "@/server/queries/firm";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Audit log" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

function Diff({ label, value }: { label: string; value: Record<string, unknown> | null }) {
  if (!value || Object.keys(value).length === 0) return null;
  return (
    <div>
      <p className="text-ink-muted mb-1 text-[11px] font-medium tracking-wide uppercase">{label}</p>
      <pre className="bg-brand-50/70 text-ink max-h-48 overflow-auto rounded-xl p-3 font-mono text-[12px] leading-relaxed">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const filters = {
    q: one(sp.q),
    actorUserId: one(sp.actor),
    entityType: one(sp.type),
    from: one(sp.from),
    to: one(sp.to),
    page: Number(one(sp.page) ?? 1) || 1,
  };
  const data = await load(() => listAuditEvents.run(filters));
  const members = await load(() => listMembers.run({}));
  const t = await getTranslations("settings.audit");
  const tc = await getTranslations("common");
  const qs = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({
      q: filters.q,
      actor: filters.actorUserId,
      type: filters.entityType,
      from: filters.from,
      to: filters.to,
    }))
      if (v) p.set(k, v);
    p.set("page", String(page));
    return `?${p.toString()}`;
  };
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted text-[13px]">{t("body")}</p>
      </div>
      <form
        method="get"
        className="glass-shine grid gap-3 rounded-[var(--radius-card)] p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="lg:col-span-2">
          <Label htmlFor="q">{tc("search")}</Label>
          <Input id="q" name="q" defaultValue={filters.q} placeholder={t("search")} />
        </div>
        <div>
          <Label htmlFor="actor">{t("who")}</Label>
          <Select id="actor" name="actor" defaultValue={filters.actorUserId ?? ""}>
            <option value="">{tc("all")}</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || m.email}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="type">{t("entity")}</Label>
          <Select id="type" name="type" defaultValue={filters.entityType ?? ""}>
            <option value="">{t("anyType")}</option>
            {data.entityTypes.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="from">{t("from")}</Label>
          <Input id="from" name="from" type="date" defaultValue={filters.from} />
        </div>
        <div>
          <Label htmlFor="to">{t("to")}</Label>
          <Input id="to" name="to" type="date" defaultValue={filters.to} />
        </div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-6">
          <Button type="submit">{tc("filter")}</Button>
          <Button asChild variant="ghost">
            <Link href="/settings/audit">{tc("reset")}</Link>
          </Button>
        </div>
      </form>

      {data.rows.length === 0 ? (
        <EmptyState icon={ScrollText} title={t("title")} body={t("empty")} />
      ) : (
        <ol className="surface-solid divide-line divide-y rounded-[var(--radius-card)]">
          {data.rows.map((r) => (
            <li key={r.id}>
              <details className="group">
                <summary className="hover:bg-brand-50/40 flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <span className="text-ink-muted w-44 shrink-0 text-[12px] tabular-nums">
                    {formatDateTime(r.at)}
                  </span>
                  <span className="text-brand-900 font-mono text-[13px] font-medium">
                    {r.action}
                  </span>
                  <span className="text-ink-soft text-[13px]">{r.entityType}</span>
                  <span className="text-ink ml-auto text-[13px]">
                    {r.actorName ?? (r.actorKind === "user" ? "—" : t("system"))}
                  </span>
                </summary>
                <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
                  <Diff label={t("before")} value={r.before} />
                  <Diff label={t("after")} value={r.after} />
                  <p className="text-ink-muted text-[12px] sm:col-span-2">
                    {t("entity")}: <span className="font-mono">{r.entityId ?? "—"}</span> ·{" "}
                    {t("ip")}: {r.ip ?? "—"} · {t("device")}: {r.userAgent?.slice(0, 80) ?? "—"}
                    <br />
                    hash <span className="font-mono">{r.hash?.slice(0, 16)}…</span>
                  </p>
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
      <div className="flex justify-between">
        {data.page > 1 ? (
          <Button asChild variant="secondary">
            <Link href={qs(data.page - 1)}>
              <ChevronLeft aria-hidden /> {tc("previous")}
            </Link>
          </Button>
        ) : (
          <span />
        )}
        {data.hasMore ? (
          <Button asChild variant="secondary">
            <Link href={qs(data.page + 1)}>
              {tc("next")} <ChevronRight aria-hidden />
            </Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
