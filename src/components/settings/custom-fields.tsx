"use client";
import { ArchiveRestore, Archive, ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  archiveFieldDefAction,
  moveFieldDefAction,
  saveFieldDefAction,
} from "@/server/actions/custom-fields";
import { cn } from "@/lib/cn";
import {
  CUSTOM_ENTITIES,
  CUSTOM_FIELD_TYPES,
  MAX_CUSTOM_FIELDS,
  type CustomEntity,
  type CustomFieldType,
} from "@/lib/custom-field-options";

export type FieldRow = {
  id: string;
  entity: CustomEntity;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  archivedAt: Date | null;
};

function FieldDialog({
  entity,
  row,
  trigger,
}: {
  entity: CustomEntity;
  row?: FieldRow;
  trigger: React.ReactNode;
}) {
  const t = useTranslations("customFields");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(row?.label ?? "");
  const [type, setType] = useState<CustomFieldType>(row?.type ?? "text");
  const [options, setOptions] = useState((row?.options ?? []).join("\n"));
  const [required, setRequired] = useState(row?.required ?? false);
  const choice = type === "select" || type === "multiselect";
  const id = row?.id ?? `new-${entity}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        title={row ? t("editTitle") : t("addTitle")}
        description={t("noPii")}
        closeLabel={tc("close")}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveFieldDefAction({
                  ...(row ? { id: row.id } : {}),
                  entity,
                  label,
                  type,
                  options: choice
                    ? options
                        .split("\n")
                        .map((o) => o.trim())
                        .filter(Boolean)
                    : [],
                  required,
                }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("label")} htmlFor={`${id}-label`} error={fieldErr("label")}>
            <Input
              id={`${id}-label`}
              value={label}
              maxLength={60}
              required
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Field label={t("type")} htmlFor={`${id}-type`} hint={row ? t("typeLocked") : undefined}>
            <Select
              id={`${id}-type`}
              value={type}
              disabled={Boolean(row)}
              onChange={(e) => setType(e.target.value as CustomFieldType)}
            >
              {CUSTOM_FIELD_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`types.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          {choice ? (
            <Field
              label={t("options")}
              htmlFor={`${id}-options`}
              hint={t("optionsHint")}
              error={fieldErr("options")}
            >
              <Textarea
                id={`${id}-options`}
                rows={4}
                value={options}
                onChange={(e) => setOptions(e.target.value)}
              />
            </Field>
          ) : null}
          {type !== "boolean" ? (
            <label className="flex items-center justify-between gap-3 text-[14px]">
              <span className="text-ink-soft font-medium">{t("required")}</span>
              <Switch checked={required} onCheckedChange={setRequired} aria-label={t("required")} />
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
  );
}

export function CustomFieldsSettings({
  rows,
  canManage,
}: {
  rows: FieldRow[];
  canManage: boolean;
}) {
  const t = useTranslations("customFields");
  const [entity, setEntity] = useState<CustomEntity>("lead");
  const { run, pending, error } = useRun();
  const list = rows.filter((r) => r.entity === entity);
  const active = list.filter((r) => !r.archivedAt);
  const archived = list.filter((r) => r.archivedAt);
  return (
    <div className="space-y-5">
      <div className="max-w-2xl">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted text-[13px]">{t("body")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t("tabsLabel")}
          className="glass-inset inline-flex flex-wrap rounded-full p-1"
        >
          {CUSTOM_ENTITIES.map((e) => (
            <button
              key={e}
              role="tab"
              type="button"
              aria-selected={e === entity}
              onClick={() => setEntity(e)}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex h-9 items-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                e === entity
                  ? "bg-brand-900 text-white shadow"
                  : "text-ink-soft hover:text-brand-900",
              )}
            >
              {t(`entities.${e}`)}
            </button>
          ))}
        </div>
        {canManage && active.length < MAX_CUSTOM_FIELDS ? (
          <FieldDialog
            key={`add-${entity}-${active.length}`}
            entity={entity}
            trigger={
              <Button>
                <Plus aria-hidden /> {t("add")}
              </Button>
            }
          />
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {!list.length ? (
        <Card className="p-6 text-[14px]">
          {t("empty", { entity: t(`entities.${entity}`).toLowerCase() })}
        </Card>
      ) : (
        <Card className="divide-line divide-y p-0">
          {[...active, ...archived].map((r, i) => (
            <div
              key={r.id}
              className={cn(
                "flex flex-wrap items-center gap-3 px-5 py-3",
                r.archivedAt && "opacity-60",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="text-ink font-medium">
                  {r.label}
                  {r.required ? <span className="text-ink-muted"> *</span> : null}
                </p>
                <p className="text-ink-muted text-[12px]">
                  {t(`types.${r.type}`)}
                  {r.options.length ? ` · ${r.options.join(", ")}` : ""} · {t("key")}:{" "}
                  <code>{r.key}</code>
                  {r.archivedAt ? ` · ${t("archived")}` : ""}
                </p>
              </div>
              {canManage ? (
                <div className="flex items-center gap-1">
                  {!r.archivedAt ? (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={pending || i === 0}
                        aria-label={t("moveUp", { label: r.label })}
                        onClick={() => run(() => moveFieldDefAction({ id: r.id, direction: "up" }))}
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={pending || i === active.length - 1}
                        aria-label={t("moveDown", { label: r.label })}
                        onClick={() =>
                          run(() => moveFieldDefAction({ id: r.id, direction: "down" }))
                        }
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                      <FieldDialog
                        entity={entity}
                        row={r}
                        trigger={
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`${t("editTitle")}: ${r.label}`}
                          >
                            <Pencil aria-hidden />
                          </Button>
                        }
                      />
                    </>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={pending}
                    aria-label={t(r.archivedAt ? "restore" : "archive", { label: r.label })}
                    onClick={() =>
                      run(() => archiveFieldDefAction({ id: r.id, archived: !r.archivedAt }))
                    }
                  >
                    {r.archivedAt ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
