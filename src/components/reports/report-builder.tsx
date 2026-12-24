"use client";
import { Download, Play, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { deleteReportAction, saveReportAction } from "@/server/actions/reports";
import { REPORT_DIMS, REPORT_MEASURES } from "@/lib/report-options";
import type { ReportSpec } from "@/lib/report-spec";
import { LEAD_SOURCES } from "@/lib/lead-options";

export type BuilderOptions = {
  entities: ReportSpec["entity"][];
  people: { id: string; name: string }[];
  customFields: {
    entity: "lead" | "contact" | "project" | "unit" | "booking";
    key: string;
    label: string;
  }[];
  can: { share: boolean; exportReport: boolean };
};

/** The spec as URL search params, for the page, the saved-report links and the CSV export. */
export function specQuery(spec: Partial<ReportSpec>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(spec)) if (v !== undefined && v !== "") q.set(k, String(v));
  return q.toString();
}

export function ReportBuilder({ options, spec }: { options: BuilderOptions; spec: ReportSpec }) {
  const t = useTranslations("reports");
  const ts = useTranslations("leads.sources");
  const router = useRouter();
  const [s, setS] = useState<ReportSpec>(spec);
  const custom = options.customFields.filter(
    (f) =>
      (s.entity === "leads" && f.entity === "lead") ||
      (s.entity === "bookings" && f.entity === "booking"),
  );
  const dims = REPORT_DIMS[s.entity] as readonly string[];
  const measures = REPORT_MEASURES[s.entity] as readonly string[];
  const set = (patch: Partial<ReportSpec>) => setS((p) => ({ ...p, ...patch }));

  return (
    <Card className="p-5">
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("builder.title")}</h2>
      <p className="text-ink-muted mb-4 text-[13px]">{t("builder.body")}</p>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(`/reports?tab=builder&${specQuery(s)}`);
        }}
      >
        <Field label={t("builder.entity")} htmlFor="rb-entity">
          <Select
            id="rb-entity"
            value={s.entity}
            onChange={(e) => {
              const entity = e.target.value as ReportSpec["entity"];
              set({ entity, groupBy: REPORT_DIMS[entity][0], measure: "count", source: undefined });
            }}
          >
            {options.entities.map((x) => (
              <option key={x} value={x}>
                {t(`entities.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("builder.groupBy")} htmlFor="rb-group">
          <Select
            id="rb-group"
            value={s.groupBy}
            onChange={(e) => set({ groupBy: e.target.value })}
          >
            {dims.map((d) => (
              <option key={d} value={d}>
                {t(`groupBy.${d}`)}
              </option>
            ))}
            {custom.map((f) => (
              <option key={f.key} value={`custom:${f.key}`}>
                {t("builder.customGroup", { label: f.label })}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("builder.measure")} htmlFor="rb-measure">
          <Select
            id="rb-measure"
            value={s.measure}
            onChange={(e) => set({ measure: e.target.value as ReportSpec["measure"] })}
          >
            {measures.map((m) => (
              <option key={m} value={m}>
                {t(`measures.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        {options.people.length ? (
          <Field label={t("builder.owner")} htmlFor="rb-owner">
            <Select
              id="rb-owner"
              value={s.ownerId ?? ""}
              onChange={(e) => set({ ownerId: e.target.value || undefined })}
            >
              <option value="">{t("builder.anyone")}</option>
              {options.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <div className="hidden lg:block" />
        )}
        <Field label={t("builder.from")} htmlFor="rb-from">
          <Input
            id="rb-from"
            type="date"
            value={s.from ?? ""}
            onChange={(e) => set({ from: e.target.value || undefined })}
          />
        </Field>
        <Field label={t("builder.to")} htmlFor="rb-to">
          <Input
            id="rb-to"
            type="date"
            value={s.to ?? ""}
            onChange={(e) => set({ to: e.target.value || undefined })}
          />
        </Field>
        {s.entity === "leads" ? (
          <Field label={t("builder.source")} htmlFor="rb-source">
            <Select
              id="rb-source"
              value={s.source ?? ""}
              onChange={(e) =>
                set({ source: (e.target.value || undefined) as ReportSpec["source"] })
              }
            >
              <option value="">{t("builder.anySource")}</option>
              {LEAD_SOURCES.map((x) => (
                <option key={x} value={x}>
                  {ts(x)}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <div className="hidden lg:block" />
        )}
        <div className="flex items-end">
          <Button type="submit" className="w-full">
            <Play aria-hidden /> {t("builder.run")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Save and export actions shown above a report's results. */
export function ReportActions({ spec, options }: { spec: ReportSpec; options: BuilderOptions }) {
  const t = useTranslations("reports");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {done ? <span className="text-brand-700 text-[13px]">{t("builder.savedOk")}</span> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="secondary" size="sm">
            <Save aria-hidden /> {t("builder.save")}
          </Button>
        </DialogTrigger>
        <DialogContent title={t("builder.saveTitle")} closeLabel={tc("close")}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => saveReportAction({ name, spec, shared }),
                () => {
                  setOpen(false);
                  setDone(true);
                  setName("");
                },
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label={t("builder.name")} htmlFor="rs-name" error={fieldErr("name")}>
              <Input
                id="rs-name"
                value={name}
                maxLength={80}
                required
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {options.can.share ? (
              <label className="flex items-start gap-3 text-[14px]">
                <Switch
                  checked={shared}
                  onCheckedChange={setShared}
                  aria-label={t("builder.share")}
                />
                <span>
                  <span className="text-ink block font-medium">{t("builder.share")}</span>
                  <span className="text-ink-muted text-[12px]">{t("builder.shareHint")}</span>
                </span>
              </label>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" disabled={pending}>
                {tc("save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {options.can.exportReport ? (
        <Button asChild variant="secondary" size="sm" title={t("builder.exportHint")}>
          <a href={`/api/reports/export?${specQuery(spec)}`} download>
            <Download aria-hidden /> {t("builder.export")}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

export function SavedReports({
  rows,
  canShare,
}: {
  rows: { id: string; name: string; shared: boolean; mine: boolean; spec: ReportSpec }[];
  canShare: boolean;
}) {
  const t = useTranslations("reports");
  const { run, pending, error } = useRun();
  if (!rows.length) return <Card className="p-6 text-[14px]">{t("saved.empty")}</Card>;
  return (
    <div className="space-y-3">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id}>
            <Card interactive className="flex h-full flex-col gap-3 p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-brand-900 font-semibold tracking-tight">{r.name}</h3>
                <span className="bg-brand-50 text-brand-800 rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                  {r.shared ? t("saved.shared") : t("saved.mine")}
                </span>
              </div>
              <p className="text-ink-muted text-[13px]">
                {t(`entities.${r.spec.entity}`)} ·{" "}
                {r.spec.groupBy.startsWith("custom:")
                  ? t("groupBy.custom")
                  : t(`groupBy.${r.spec.groupBy}`)}{" "}
                · {t(`measures.${r.spec.measure}`)}
              </p>
              <div className="mt-auto flex items-center justify-between gap-2">
                <Button asChild size="sm">
                  <Link href={`/reports?tab=builder&${specQuery(r.spec)}`}>{t("saved.open")}</Link>
                </Button>
                {!r.shared || canShare ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={pending}
                    aria-label={t("saved.delete", { name: r.name })}
                    onClick={() => {
                      if (window.confirm(t("saved.confirmDelete")))
                        run(() => deleteReportAction({ id: r.id }));
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
