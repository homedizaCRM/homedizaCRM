"use client";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import type { ChipTone } from "@/components/crm/status-chip";
import { StageChip } from "@/components/leads/bits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { addStage, deleteStage, moveStage, updateStage } from "@/server/actions/pipelines";
import type { ActionResult } from "@/server/ops/errors";
import {
  STAGE_CATEGORIES,
  STAGE_TONES,
  type StageCategory,
  type StageTone,
} from "@/lib/lead-options";

type Stage = { id: string; name: string; category: StageCategory; tone: ChipTone; leads: number };

export function PipelinePanel({
  pipeline,
}: {
  pipeline: { id: string; name: string; stages: Stage[]; canManage: boolean };
}) {
  const t = useTranslations("settings.pipeline");
  const tc = useTranslations("common");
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
  const stages = pipeline.stages;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        {pipeline.canManage ? (
          <StageDialog
            title={t("add")}
            trigger={
              <Button>
                <Plus aria-hidden /> {t("add")}
              </Button>
            }
            pending={pending}
            onSubmit={(v, close) => run(() => addStage({ pipelineId: pipeline.id, ...v }), close)}
          />
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {!pipeline.canManage ? <Alert tone="info">{t("readOnly")}</Alert> : null}
      <Card className="p-2 sm:p-3">
        <ol className="divide-line divide-y">
          {stages.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-2 py-3">
              <div className="flex items-center gap-3">
                <span className="text-ink-muted w-5 text-right text-[13px] tabular-nums">
                  {i + 1}
                </span>
                <StageChip name={s.name} tone={s.tone} />
                <span className="text-ink-muted text-[12px]">
                  {t(`categories.${s.category}`)} · {t("leads", { count: s.leads })}
                </span>
              </div>
              {pipeline.canManage ? (
                <div className="flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("moveUp", { name: s.name })}
                    disabled={pending || i === 0}
                    onClick={() => run(() => moveStage({ stageId: s.id, direction: "up" }))}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("moveDown", { name: s.name })}
                    disabled={pending || i === stages.length - 1}
                    onClick={() => run(() => moveStage({ stageId: s.id, direction: "down" }))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <StageDialog
                    title={s.name}
                    initial={s}
                    trigger={
                      <Button size="sm" variant="secondary">
                        {tc("edit")}
                      </Button>
                    }
                    pending={pending}
                    onSubmit={(v, close) => run(() => updateStage({ stageId: s.id, ...v }), close)}
                  />
                  <DeleteStageDialog
                    stage={s}
                    others={stages.filter((x) => x.id !== s.id)}
                    pending={pending}
                    onDelete={(moveToStageId, close) =>
                      run(() => deleteStage({ stageId: s.id, moveToStageId }), close)
                    }
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

function StageDialog({
  title,
  trigger,
  initial,
  pending,
  onSubmit,
}: {
  title: string;
  trigger: React.ReactNode;
  initial?: Stage;
  pending: boolean;
  onSubmit: (
    v: { name: string; category: StageCategory; tone: StageTone },
    close: () => void,
  ) => void;
}) {
  const t = useTranslations("settings.pipeline");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title} closeLabel={tc("close")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            onSubmit(
              {
                name: String(f.get("name") ?? ""),
                category: String(f.get("category")) as StageCategory,
                tone: String(f.get("tone")) as StageTone,
              },
              () => setOpen(false),
            );
          }}
        >
          <Field label={t("name")} htmlFor="stage-name">
            <Input
              id="stage-name"
              name="name"
              defaultValue={initial?.name}
              required
              maxLength={40}
            />
          </Field>
          <Field label={t("category")} htmlFor="stage-category">
            <Select id="stage-category" name="category" defaultValue={initial?.category ?? "open"}>
              {STAGE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`categories.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("tone")} htmlFor="stage-tone">
            <Select id="stage-tone" name="tone" defaultValue={initial?.tone ?? "sky"}>
              {STAGE_TONES.map((c) => (
                <option key={c} value={c}>
                  {t(`tones.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={pending} disabled={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteStageDialog({
  stage,
  others,
  pending,
  onDelete,
}: {
  stage: Stage;
  others: Stage[];
  pending: boolean;
  onDelete: (moveToStageId: string, close: () => void) => void;
}) {
  const t = useTranslations("settings.pipeline");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(others[0]?.id ?? "");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={t("delete", { name: stage.name })}>
          <Trash2 aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent title={t("deleteTitle")} description={stage.name} closeLabel={tc("close")}>
        <div className="space-y-4">
          <Field label={t("moveLeadsTo")} htmlFor="move-to">
            <Select id="move-to" value={target} onChange={(e) => setTarget(e.target.value)}>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              disabled={!target || pending}
              loading={pending}
              onClick={() => onDelete(target, () => setOpen(false))}
            >
              {tc("delete")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
