"use client";
import { Eye, FileText, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { formatINR } from "@/lib/format";
import { MAX_EXTRAS, QUOTE_VALID_DAYS, type QuoteStatus } from "@/lib/quote-options";
import type { QuoteBreakdown } from "@/lib/quotes";
import { createQuoteAction, previewQuoteAction } from "@/server/actions/quotes";
import type { LeadQuotesData } from "@/server/queries/quotes";
import { CostSheet } from "./cost-sheet";

const TONE: Record<QuoteStatus | "expired", ChipTone> = {
  open: "sky",
  booked: "emerald",
  withdrawn: "neutral",
  expired: "amber",
};

export function QuoteStatusChip({ status, expired }: { status: QuoteStatus; expired: boolean }) {
  const t = useTranslations("quotes");
  const k = expired ? "expired" : status;
  return <StatusChip tone={TONE[k]}>{t(`status.${k}`)}</StatusChip>;
}

/** The lead's quotes in the right rail, with New quote. */
export function LeadQuotesCard({ leadId, q }: { leadId: string; q: LeadQuotesData }) {
  const t = useTranslations("quotes");
  const [open, setOpen] = useState(false);
  if (!q.rows.length && !q.can.create) return null;
  return (
    <section
      className="glass-shine space-y-3 rounded-[var(--radius-card)] p-5"
      aria-labelledby="lead-quotes-title"
      data-testid="lead-quotes"
    >
      <h2
        id="lead-quotes-title"
        className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold"
      >
        <FileText className="size-4" aria-hidden /> {t("title")}
      </h2>
      {q.rows.length ? (
        <ul className="space-y-2">
          {q.rows.slice(0, 5).map((r) => (
            <li key={r.id}>
              <Link
                href={`/quotes/${r.id}`}
                className="glass-inset focus-visible:ring-brand-600 flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 hover:bg-white focus-visible:ring-2 focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <span className="text-price block text-[15px] font-semibold">
                    {formatINR(r.totalPaise)}
                  </span>
                  <span className="text-ink-muted block truncate text-[12px]">
                    {[r.unit.projectName, r.unit.towerName, r.unit.unitNumber]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="text-ink-muted flex items-center gap-1 text-[12px]">
                    {r.number}
                    {r.viewCount ? (
                      <>
                        {" · "}
                        <Eye className="size-3" aria-hidden />
                        {t("views", { n: r.viewCount })}
                      </>
                    ) : null}
                  </span>
                </span>
                <QuoteStatusChip status={r.status} expired={r.expired} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-muted text-[13px]">{t("none")}</p>
      )}
      {q.can.create ? (
        <>
          <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}>
            <Plus className="size-4" aria-hidden /> {t("new")}
          </Button>
          {open ? <NewQuoteDialog leadId={leadId} units={q.units} onOpenChange={setOpen} /> : null}
        </>
      ) : null}
    </section>
  );
}

type Extra = { label: string; amount: string };

function NewQuoteDialog({
  leadId,
  units,
  onOpenChange,
}: {
  leadId: string;
  units: LeadQuotesData["units"];
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("quotes");
  const te = useTranslations("errors");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const projects = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of units) m.set(u.projectId ?? "", u.projectName ?? u.society ?? t("resale"));
    return [...m.entries()];
  }, [units, t]);
  const [project, setProject] = useState(projects[0]?.[0] ?? "");
  const [unitId, setUnitId] = useState("");
  const [discount, setDiscount] = useState("");
  const [gst, setGst] = useState("");
  const [stamp, setStamp] = useState("");
  const [woman, setWoman] = useState(false);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [validDays, setValidDays] = useState<number>(15);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<QuoteBreakdown | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();
  const seq = useRef(0);

  const inProject = units.filter((u) => (u.projectId ?? "") === project);
  const input = {
    leadId,
    unitId,
    discount,
    gstPercent: gst,
    stampDutyPercent: stamp,
    womanBuyer: woman,
    extras: extras.filter((e) => e.label.trim() || e.amount.trim()),
    validDays,
    note,
  };
  const key = JSON.stringify(input);

  // The live cost sheet: re-priced on the server a moment after the last change.
  useEffect(() => {
    const req = JSON.parse(key) as typeof input;
    if (!req.unitId) return;
    const mine = ++seq.current;
    const timer = setTimeout(
      () =>
        startPreview(async () => {
          const r = await previewQuoteAction(req);
          if (mine !== seq.current) return;
          if (r.ok) {
            setPreview(r.data.breakdown);
            setPreviewError(null);
          } else {
            setPreview(null);
            setPreviewError(
              r.error.code === "validation" && r.error.message ? r.error.message : te(r.error.code),
            );
          }
        }),
      300,
    );
    return () => clearTimeout(timer);
  }, [key, te]);

  const save = () =>
    run(
      async () => {
        const r = await createQuoteAction(input);
        if (r.ok) router.push(`/quotes/${r.data.id}`);
        return r;
      },
      () => onOpenChange(false),
    );

  const unitLabel = (u: LeadQuotesData["units"][number]) =>
    [
      u.towerName,
      u.unitNumber,
      u.bhk ? t("bhk", { n: u.bhk }) : null,
      u.status === "hold" ? t("onHold") : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("newTitle")} description={t("newHint")} className="max-w-2xl">
        {!units.length ? (
          <Alert tone="info">{t("noUnits")}</Alert>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-3">
              <Field label={t("project")} htmlFor="q-project">
                <Select
                  id="q-project"
                  value={project}
                  onChange={(e) => {
                    setProject(e.target.value);
                    setUnitId("");
                    setPreview(null);
                  }}
                >
                  {projects.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("unit")} htmlFor="q-unit" error={fieldErr("unitId")}>
                <Select id="q-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                  <option value="">{t("pickUnit")}</option>
                  {inProject.map((u) => (
                    <option key={u.id} value={u.id}>
                      {unitLabel(u)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label={t("discount")}
                htmlFor="q-discount"
                hint={t("discountHint")}
                error={fieldErr("discount")}
              >
                <Input
                  id="q-discount"
                  inputMode="decimal"
                  value={discount}
                  placeholder="1 L"
                  onChange={(e) => setDiscount(e.target.value)}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label={t("gst")}
                  htmlFor="q-gst"
                  hint={t("defaultHint")}
                  error={fieldErr("gstPercent")}
                >
                  <Input
                    id="q-gst"
                    inputMode="decimal"
                    value={gst}
                    placeholder={preview ? String(preview.gstBps / 100) : "5"}
                    onChange={(e) => setGst(e.target.value)}
                  />
                </Field>
                <Field
                  label={t("stampDuty")}
                  htmlFor="q-stamp"
                  hint={t("defaultHint")}
                  error={fieldErr("stampDutyPercent")}
                >
                  <Input
                    id="q-stamp"
                    inputMode="decimal"
                    value={stamp}
                    placeholder={preview ? String(preview.stampDutyBps / 100) : "4.9"}
                    onChange={(e) => setStamp(e.target.value)}
                  />
                </Field>
              </div>
              <label className="flex min-h-10 items-center justify-between gap-3 text-[14px]">
                <span>
                  {t("womanBuyer")}
                  <span className="text-ink-muted block text-[12px]">{t("womanBuyerHint")}</span>
                </span>
                <Switch checked={woman} onCheckedChange={setWoman} aria-label={t("womanBuyer")} />
              </label>
              <fieldset className="space-y-2">
                <legend className="text-ink mb-1 text-[13px] font-medium">{t("extras")}</legend>
                <p className="text-ink-muted text-[12px]">{t("extrasHint")}</p>
                {extras.map((e, i) => (
                  <div key={i} className="flex gap-2">
                    <Input
                      aria-label={t("extraLabel")}
                      placeholder={t("extraLabelPlaceholder")}
                      value={e.label}
                      onChange={(ev) =>
                        setExtras(
                          extras.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)),
                        )
                      }
                    />
                    <Input
                      aria-label={t("extraAmount")}
                      placeholder="50,000"
                      inputMode="decimal"
                      className="w-32"
                      value={e.amount}
                      onChange={(ev) =>
                        setExtras(
                          extras.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)),
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("removeExtra")}
                      onClick={() => setExtras(extras.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                ))}
                {extras.length < MAX_EXTRAS ? (
                  <Button
                    variant="ghost"
                    onClick={() => setExtras([...extras, { label: "", amount: "" }])}
                  >
                    <Plus className="size-4" aria-hidden /> {t("addExtra")}
                  </Button>
                ) : null}
              </fieldset>
              <Field label={t("validFor")} htmlFor="q-valid">
                <Select
                  id="q-valid"
                  value={validDays}
                  onChange={(e) => setValidDays(Number(e.target.value))}
                >
                  {QUOTE_VALID_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {t("days", { n: d })}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label={t("note")}
                htmlFor="q-note"
                hint={t("noteHint")}
                error={fieldErr("note")}
              >
                <Textarea
                  id="q-note"
                  rows={2}
                  maxLength={300}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </div>
            <div className="space-y-3" aria-live="polite" aria-busy={previewing}>
              <h3 className="text-brand-900 text-[15px] font-semibold">{t("preview")}</h3>
              {previewError ? <Alert tone="error">{previewError}</Alert> : null}
              {preview ? (
                <CostSheet b={preview} className={previewing ? "opacity-70" : undefined} />
              ) : !previewError ? (
                <p className="text-ink-muted glass-inset rounded-2xl p-4 text-[13px]">
                  {t("previewEmpty")}
                </p>
              ) : null}
            </div>
          </div>
        )}
        {error ? (
          <Alert tone="error" className="mt-4">
            {error}
          </Alert>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button disabled={!unitId || !preview || pending} onClick={save}>
            {t("save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
