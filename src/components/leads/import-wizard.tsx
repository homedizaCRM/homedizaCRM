"use client";
import { FileSpreadsheet, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { commitImport, previewImportAction, uploadImport } from "@/server/actions/imports";
import type { ActionResult } from "@/server/ops/errors";
import { formatDate } from "@/lib/format";
import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  IMPORT_FIELDS,
  LEAD_SOURCES,
  type ConsentPurpose,
  type ImportField,
} from "@/lib/lead-options";
import { ToggleGroup } from "./bits";

function useErr() {
  const te = useTranslations("errors");
  return (r: ActionResult<unknown>) =>
    r.ok
      ? null
      : (r.error.fieldErrors && Object.values(r.error.fieldErrors)[0]?.[0]) ||
        (r.error.code === "validation" ? r.error.message : te(r.error.code));
}

const STATUS_TONE: Record<string, ChipTone> = {
  new: "sky",
  duplicate: "amber",
  invalid: "rose",
  imported: "emerald",
  skipped: "neutral",
  failed: "rose",
  pending: "neutral",
  uploaded: "sky",
  previewed: "sky",
  queued: "amber",
  running: "amber",
  done: "emerald",
};

// ---- Step 1: upload ---------------------------------------------------------------------------------

export function ImportUpload({
  recent,
}: {
  recent: {
    id: string;
    fileName: string;
    status: string;
    totalRows: number;
    createdAt: Date;
    createdByName: string | null;
  }[];
}) {
  const t = useTranslations("import");
  const router = useRouter();
  const toErr = useErr();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-5">
      <Card className="p-6">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <span className="bg-brand-50 text-brand-700 inline-flex size-14 items-center justify-center rounded-full">
            <FileSpreadsheet className="size-7" aria-hidden />
          </span>
          <p className="text-ink-soft max-w-md text-[14px]">{t("uploadHint")}</p>
          {error ? <Alert tone="error">{error}</Alert> : null}
          <input
            ref={ref}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            aria-label={t("upload")}
            data-testid="import-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              start(async () => {
                const r = await uploadImport({ file });
                setError(toErr(r));
                if (r.ok) router.push(`/leads/import/${r.data.id}`);
              });
            }}
          />
          <Button size="lg" loading={pending} onClick={() => ref.current?.click()}>
            <Upload aria-hidden /> {pending ? t("uploading") : t("upload")}
          </Button>
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">{t("recent")}</h2>
        {recent.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{t("noRecent")}</p>
        ) : (
          <ul className="divide-line divide-y">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <Link
                  href={`/leads/import/${r.id}`}
                  className="text-brand-900 -my-2.5 min-w-0 truncate py-2.5 font-medium hover:underline"
                >
                  {r.fileName}
                </Link>
                <span className="text-ink-muted flex shrink-0 items-center gap-2 text-[12px]">
                  {t("rows", { count: r.totalRows })} · {formatDate(r.createdAt)}
                  <StatusChip tone={STATUS_TONE[r.status] ?? "neutral"}>
                    {t(`statuses.${r.status as "done"}`)}
                  </StatusChip>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ---- Steps 2-4: map, check, run ---------------------------------------------------------------------

type ImportData = {
  import: {
    id: string;
    fileName: string;
    status: string;
    headers: string[];
    mapping: Partial<Record<ImportField, number>>;
    defaults: {
      ownerId: string | null;
      stageId: string;
      source: (typeof LEAD_SOURCES)[number];
      consentSource: (typeof CONSENT_SOURCES)[number];
      consentPurposes: ConsentPurpose[];
      duplicateMode: "skip" | "add_lead";
    } | null;
    counts: Partial<Record<string, number>>;
    totalRows: number;
    stale: boolean;
  };
  sample: string[][];
  rows: {
    rowNumber: number;
    name: string;
    phone: string;
    status: string;
    error: string | null;
    leadId: string | null;
  }[];
  stages: { id: string; name: string; category: string }[];
  members: { userId: string; name: string }[];
  me: { userId: string; name: string };
  canReassign: boolean;
};

export function ImportWizard({ data }: { data: ImportData }) {
  const t = useTranslations("import");
  const tl = useTranslations("leads");
  const router = useRouter();
  const toErr = useErr();
  const imp = data.import;
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(imp.status === "uploaded");
  const [confirmed, setConfirmed] = useState(false);
  // Column index -> field
  const [byColumn, setByColumn] = useState<(ImportField | "")[]>(() =>
    imp.headers.map(
      (_, i) => (Object.entries(imp.mapping).find(([, c]) => c === i)?.[0] as ImportField) ?? "",
    ),
  );
  const [purposes, setPurposes] = useState<ConsentPurpose[]>(
    imp.defaults?.consentPurposes ?? ["servicing"],
  );
  const running = imp.status === "queued" || imp.status === "running";

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(id);
  }, [running, router]);

  const mapping = () => {
    const m: Partial<Record<ImportField, number>> = {};
    byColumn.forEach((f, i) => {
      if (f && m[f] === undefined) m[f] = i;
    });
    return m;
  };

  const check = (form: HTMLFormElement) => {
    const f = new FormData(form);
    const v = (k: string) => String(f.get(k) ?? "");
    start(async () => {
      const r = await previewImportAction({
        importId: imp.id,
        mapping: mapping(),
        defaults: {
          ownerId: v("ownerId") || null,
          stageId: v("stageId"),
          source: v("source") as (typeof LEAD_SOURCES)[number],
          consentSource: v("consentSource") as (typeof CONSENT_SOURCES)[number],
          consentPurposes: purposes,
          duplicateMode: v("duplicateMode") as "skip" | "add_lead",
        },
      });
      setError(toErr(r));
      if (r.ok) {
        setEditing(false);
        router.refresh();
      }
    });
  };

  const commit = () =>
    start(async () => {
      const r = await commitImport({ importId: imp.id, confirmed: confirmed as true });
      setError(toErr(r));
      router.refresh();
    });

  const c = imp.counts;
  const toImport =
    (c.new ?? 0) + (imp.defaults?.duplicateMode === "add_lead" ? (c.duplicate ?? 0) : 0);

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2 text-[13px]" aria-label={t("title")}>
        {(["map", "preview", "run"] as const).map((s, i) => {
          const active =
            (s === "map" && editing) ||
            (s === "preview" && !editing && imp.status === "previewed") ||
            (s === "run" && ["queued", "running", "done", "failed"].includes(imp.status));
          return (
            <li
              key={s}
              aria-current={active ? "step" : undefined}
              className={
                active
                  ? "bg-brand-900 rounded-full px-3 py-1 text-white"
                  : "glass-inset text-ink-soft rounded-full px-3 py-1"
              }
            >
              {i + 1}. {t(`steps.${s}`)}
            </li>
          );
        })}
      </ol>
      {error ? <Alert tone="error">{error}</Alert> : null}

      {editing && !running && imp.status !== "done" ? (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            check(e.currentTarget);
          }}
        >
          <Card className="p-5">
            <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("mapTitle")}</h2>
            <p className="text-ink-muted mb-4 text-[13px]">{t("mapBody")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {imp.headers.map((h, i) => (
                <Field
                  key={i}
                  label={h}
                  htmlFor={`col-${i}`}
                  hint={data.sample
                    .map((r) => r[i])
                    .filter(Boolean)
                    .slice(0, 2)
                    .join(" · ")}
                >
                  <Select
                    id={`col-${i}`}
                    value={byColumn[i]}
                    onChange={(e) =>
                      setByColumn((v) =>
                        v.map((x, j) =>
                          j === i
                            ? (e.target.value as ImportField | "")
                            : x === e.target.value
                              ? ""
                              : x,
                        ),
                      )
                    }
                  >
                    <option value="">{t("skip")}</option>
                    {IMPORT_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {t(`fields.${f}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="text-brand-900 mb-4 text-xl font-semibold tracking-tight">
              {t("defaults")}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("owner")} htmlFor="ownerId">
                <Select
                  id="ownerId"
                  name="ownerId"
                  defaultValue={imp.defaults?.ownerId ?? data.me.userId}
                  disabled={!data.canReassign}
                >
                  <option value={data.me.userId}>{tl("form.me", { name: data.me.name })}</option>
                  {data.canReassign ? <option value="">{tl("unassigned")}</option> : null}
                  {data.members
                    .filter((m) => m.userId !== data.me.userId)
                    .map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label={t("stage")} htmlFor="stageId">
                <Select
                  id="stageId"
                  name="stageId"
                  defaultValue={imp.defaults?.stageId ?? data.stages[0]?.id}
                >
                  {data.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("source")} htmlFor="source">
                <Select id="source" name="source" defaultValue={imp.defaults?.source ?? "other"}>
                  {LEAD_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {tl(`sources.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("duplicates")} htmlFor="duplicateMode">
                <Select
                  id="duplicateMode"
                  name="duplicateMode"
                  defaultValue={imp.defaults?.duplicateMode ?? "skip"}
                >
                  <option value="skip">{t("duplicateModes.skip")}</option>
                  <option value="add_lead">{t("duplicateModes.add_lead")}</option>
                </Select>
              </Field>
              <Field label={t("consentSource")} htmlFor="consentSource">
                <Select
                  id="consentSource"
                  name="consentSource"
                  defaultValue={imp.defaults?.consentSource ?? "import"}
                >
                  {CONSENT_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {tl(`consentSources.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div>
                <p className="text-ink-soft mb-1.5 text-[13px] font-medium">
                  {t("consentPurposes")}
                </p>
                <ToggleGroup
                  name="purposes"
                  label={t("consentPurposes")}
                  options={CONSENT_PURPOSES}
                  value={purposes}
                  onChange={setPurposes}
                  render={(p) => tl(`consentPurposes.${p}`)}
                />
              </div>
            </div>
          </Card>
          <div className="flex justify-end">
            <Button type="submit" size="lg" loading={pending} disabled={pending}>
              {t("check")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {imp.status === "done"
                  ? t("done")
                  : imp.status === "previewed"
                    ? t("previewTitle")
                    : t("steps.run")}
              </h2>
              {imp.status === "previewed" ? (
                <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                  {t("changeMapping")}
                </Button>
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(imp.status === "previewed"
                ? ["new", "duplicate", "invalid"]
                : ["imported", "skipped", "failed", "new"]
              ).map((k) =>
                k === "new" && imp.status !== "previewed" && !c.new && !c.duplicate ? null : (
                  <div key={k} className="glass-inset rounded-xl p-3">
                    <dt className="text-ink-muted text-[12px]">{t(`counts.${k as "new"}`)}</dt>
                    <dd
                      className="text-brand-900 text-kpi font-semibold"
                      data-testid={`count-${k}`}
                    >
                      {(c[k] ?? 0).toLocaleString("en-IN")}
                    </dd>
                  </div>
                ),
              )}
            </dl>
            {running ? (
              <p className="text-ink-soft mt-3 text-[14px]" aria-live="polite">
                {t("running")}
              </p>
            ) : null}
            {imp.status === "failed" ? (
              <Alert tone="error" className="mt-3">
                {t("failed")}
              </Alert>
            ) : null}
            {imp.stale ? (
              <Button
                className="mt-3"
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setConfirmed(true);
                  start(async () => {
                    const r = await commitImport({ importId: imp.id, confirmed: true });
                    setError(toErr(r));
                    router.refresh();
                  });
                }}
              >
                {t("resume")}
              </Button>
            ) : null}
            {imp.status === "previewed" ? (
              <div className="mt-4 space-y-3">
                <label className="flex items-start gap-3 text-[14px]">
                  <input
                    type="checkbox"
                    className="accent-brand-900 mt-0.5 size-5"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  {t("confirm")}
                </label>
                <Button
                  size="lg"
                  disabled={!confirmed || pending || toImport === 0}
                  loading={pending}
                  onClick={commit}
                >
                  {t("start", { count: toImport })}
                </Button>
              </div>
            ) : null}
            {imp.status === "done" ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button asChild>
                  <Link href="/leads">{t("viewLeads")}</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link href="/leads/import">{t("another")}</Link>
                </Button>
              </div>
            ) : null}
          </Card>
          {data.rows.length ? (
            <Table>
              <THead>
                <tr>
                  <TH>{t("rowCol")}</TH>
                  <TH>{t("fields.name")}</TH>
                  <TH>{t("fields.phone")}</TH>
                  <TH>{t("statusCol")}</TH>
                </tr>
              </THead>
              <TBody>
                {data.rows.map((r) => (
                  <TR key={r.rowNumber}>
                    <TD className="text-ink-muted tabular-nums">{r.rowNumber}</TD>
                    <TD>
                      {r.leadId ? (
                        <Link
                          href={`/leads/${r.leadId}`}
                          className="tap-area text-brand-900 hover:underline"
                        >
                          {r.name || "—"}
                        </Link>
                      ) : (
                        r.name || "—"
                      )}
                    </TD>
                    <TD className="tabular-nums">{r.phone || "—"}</TD>
                    <TD>
                      <StatusChip tone={STATUS_TONE[r.status] ?? "neutral"}>
                        {t(`counts.${r.status as "new"}`)}
                      </StatusChip>
                      {r.error ? (
                        <span className="text-ink-muted ml-2 text-[12px]">
                          {t(`errors.${r.error as "name"}`)}
                        </span>
                      ) : null}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ) : null}
        </>
      )}
    </div>
  );
}
