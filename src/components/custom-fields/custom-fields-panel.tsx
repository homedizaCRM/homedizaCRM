"use client";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { saveCustomValuesAction } from "@/server/actions/custom-fields";
import { cn } from "@/lib/cn";
import { customText, type CustomEntity, type CustomFieldDef } from "@/lib/custom-fields";
import { formatDate } from "@/lib/format";

export type CustomPanelData = {
  defs: CustomFieldDef[];
  values: Record<string, unknown>;
  canEdit: boolean;
};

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
        filled.length ? (
          <dl className="grid gap-x-4 gap-y-2.5 text-[14px] sm:grid-cols-2">
            {data.defs.map((d) => (
              <div key={d.key} className="min-w-0">
                <dt className="text-ink-muted text-[12px]">{d.label}</dt>
                <dd className="text-ink break-words">
                  {display(d, data.values[d.key], tc("yes"), tc("no")) || t("notSet")}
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
