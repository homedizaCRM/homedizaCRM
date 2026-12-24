"use client";
import { Paperclip, Pencil, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FilePicker } from "@/components/crm/file-picker";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  removeCustomFileAction,
  saveCustomValuesAction,
  uploadCustomFileAction,
} from "@/server/actions/custom-fields";
import { cn } from "@/lib/cn";
import { customText, type CustomEntity, type CustomFieldDef } from "@/lib/custom-field-options";
import { formatDate } from "@/lib/format";

export type CustomPanelData = {
  defs: CustomFieldDef[];
  values: Record<string, unknown>;
  /** Names of the files in "file" fields, by field key. */
  files?: Record<string, { id: string; name: string }>;
  canEdit: boolean;
};

/** A "file" field: open the current file; upload, replace or remove it right away. */
function FileField({
  entity,
  id,
  def,
  file,
  canEdit,
}: {
  entity: CustomEntity;
  id: string;
  def: CustomFieldDef;
  file: { id: string; name: string } | undefined;
  canEdit: boolean;
}) {
  const t = useTranslations("customFields");
  const { run, pending, error, fieldErr } = useRun();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        {file ? (
          <a
            href={`/api/custom-files/${file.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-8 max-w-full items-center gap-1 truncate rounded-full hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            <Paperclip className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{file.name}</span>
          </a>
        ) : (
          <span className="text-ink-muted">{t("notSet")}</span>
        )}
        {canEdit ? (
          <>
            <FilePicker
              label={file ? t("replaceFile") : t("uploadFile")}
              variant="ghost"
              pending={pending}
              testId={`cf-file-${entity}-${def.key}`}
              onFile={(f) =>
                run(() => uploadCustomFileAction({ entity, id, key: def.key, file: f }))
              }
            />
            {file && !def.required ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={pending}
                aria-label={t("removeFile", { field: def.label })}
                onClick={() => {
                  if (window.confirm(t("removeFileConfirm")))
                    run(() => removeCustomFileAction({ entity, id, key: def.key }));
                }}
              >
                <X aria-hidden />
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {error || fieldErr("file") ? (
        <p className="mt-1 text-[12px] text-rose-700">{fieldErr("file") ?? error}</p>
      ) : null}
    </div>
  );
}

function display(def: CustomFieldDef, v: unknown, yes: string, no: string): string {
  if (def.type === "boolean" && typeof v === "boolean") return v ? yes : no;
  if (def.type === "date" && typeof v === "string" && v) return formatDate(v);
  return customText(def, v);
}

/**
 * Your firm's own fields on a record (lead, contact, project, unit or booking). Shows the values,
 * and an edit form for people who may change the record. The server checks scope and permission.
 */
export function CustomFieldsPanel({
  entity,
  id,
  data,
  title,
  className,
}: {
  entity: CustomEntity;
  id: string;
  data: CustomPanelData;
  title?: string;
  className?: string;
}) {
  const t = useTranslations("customFields");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>(data.values);
  if (!data.defs.length) return null;
  const filled = data.defs.filter((d) => {
    const v = data.values[d.key];
    return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
  });
  const set = (k: string, v: unknown) => setDraft((p) => ({ ...p, [k]: v }));

  return (
    <Card role="region" aria-label={title ?? t("panelTitle")} className={cn("p-5", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-brand-900 text-xl font-semibold tracking-tight">
          {title ?? t("panelTitle")}
        </h3>
        {data.canEdit && !editing ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(data.values);
              setEditing(true);
            }}
          >
            <Pencil aria-hidden /> {tc("edit")}
          </Button>
        ) : null}
      </div>
      {!editing ? (
        filled.length || (data.canEdit && data.defs.some((d) => d.type === "file")) ? (
          <dl className="grid gap-x-4 gap-y-2.5 text-[14px] sm:grid-cols-2">
            {data.defs.map((d) => (
              <div key={d.key} className="min-w-0">
                <dt className="text-ink-muted text-[12px]">{d.label}</dt>
                <dd className="text-ink break-words">
                  {d.type === "file" ? (
                    <FileField
                      entity={entity}
                      id={id}
                      def={d}
                      file={data.files?.[d.key]}
                      canEdit={data.canEdit}
                    />
                  ) : (
                    display(d, data.values[d.key], tc("yes"), tc("no")) || t("notSet")
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-ink-muted text-[14px]">{t("panelEmpty")}</p>
        )
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => saveCustomValuesAction({ entity, id, values: draft }),
              () => setEditing(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {data.defs.map((d) => {
            const fid = `cf-${entity}-${d.key}`;
            const v = draft[d.key];
            const err = fieldErr(`custom.${d.key}`);
            const label = d.required ? `${d.label} *` : d.label;
            switch (d.type) {
              case "file":
                return (
                  <div key={d.key}>
                    <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{label}</p>
                    <FileField
                      entity={entity}
                      id={id}
                      def={d}
                      file={data.files?.[d.key]}
                      canEdit={data.canEdit}
                    />
                  </div>
                );
              case "boolean":
                return (
                  <label
                    key={d.key}
                    className="flex min-h-10 items-center justify-between gap-3 text-[14px]"
                  >
                    <span className="text-ink-soft font-medium">{d.label}</span>
                    <Switch
                      id={fid}
                      checked={v === true}
                      onCheckedChange={(c) => set(d.key, c)}
                      aria-label={d.label}
                    />
                  </label>
                );
              case "select":
                return (
                  <Field key={d.key} label={label} htmlFor={fid} error={err}>
                    <Select
                      id={fid}
                      value={typeof v === "string" ? v : ""}
                      onChange={(e) => set(d.key, e.target.value)}
                    >
                      <option value="">{t("pickOne")}</option>
                      {d.options.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  </Field>
                );
              case "multiselect": {
                const arr = Array.isArray(v) ? (v as string[]) : [];
                return (
                  <fieldset key={d.key}>
                    <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
                      {label}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {d.options.map((o) => {
                        const on = arr.includes(o);
                        return (
                          <button
                            key={o}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              set(d.key, on ? arr.filter((x) => x !== o) : [...arr, o])
                            }
                            className={cn(
                              "focus-visible:ring-brand-600 min-h-10 rounded-full px-3.5 text-[13px] transition-colors focus-visible:ring-2 focus-visible:outline-none",
                              on
                                ? "bg-brand-900 text-white"
                                : "glass-inset text-ink-soft hover:text-brand-900",
                            )}
                          >
                            {o}
                          </button>
                        );
                      })}
                    </div>
                    {err ? <p className="mt-1 text-[12px] text-rose-700">{err}</p> : null}
                  </fieldset>
                );
              }
              case "number":
                return (
                  <Field key={d.key} label={label} htmlFor={fid} error={err}>
                    <Input
                      id={fid}
                      inputMode="decimal"
                      value={typeof v === "number" || typeof v === "string" ? String(v) : ""}
                      onChange={(e) => set(d.key, e.target.value)}
                    />
                  </Field>
                );
              case "date":
                return (
                  <Field key={d.key} label={label} htmlFor={fid} error={err}>
                    <Input
                      id={fid}
                      type="date"
                      value={typeof v === "string" ? v : ""}
                      onChange={(e) => set(d.key, e.target.value)}
                    />
                  </Field>
                );
              default:
                return (
                  <Field key={d.key} label={label} htmlFor={fid} error={err}>
                    <Textarea
                      id={fid}
                      rows={2}
                      className="min-h-10"
                      maxLength={500}
                      value={typeof v === "string" ? v : ""}
                      onChange={(e) => set(d.key, e.target.value)}
                    />
                  </Field>
                );
            }
          })}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
