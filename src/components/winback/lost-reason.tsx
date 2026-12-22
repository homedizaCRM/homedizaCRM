"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { LOST_REASONS, type LostReason } from "@/lib/winback";

export type LostPick = { code: LostReason | null; note: string };

/** Reason list + optional note. The reason decides whether win-back brings the lead back. */
export function LostReasonFields({
  value,
  onChange,
  idPrefix,
}: {
  value: LostPick;
  onChange: (v: LostPick) => void;
  idPrefix: string;
}) {
  const t = useTranslations("winback.lost");
  return (
    <>
      <Field label={t("reason")} htmlFor={`${idPrefix}-reason`}>
        <Select
          id={`${idPrefix}-reason`}
          value={value.code ?? ""}
          required
          onChange={(e) =>
            onChange({ ...value, code: (e.target.value || null) as LostReason | null })
          }
          data-testid="lost-reason"
        >
          <option value="">{t("pick")}</option>
          {LOST_REASONS.map((r) => (
            <option key={r} value={r}>
              {t(`reasons.${r}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t("note")} htmlFor={`${idPrefix}-note`}>
        <Input
          id={`${idPrefix}-note`}
          value={value.note}
          maxLength={200}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          placeholder={t("notePlaceholder")}
        />
      </Field>
    </>
  );
}

/** Asked when a lead is moved to a lost stage from its own page. */
export function LostReasonDialog({
  open,
  onOpenChange,
  stageName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stageName: string;
  onConfirm: (v: LostPick) => void;
}) {
  const t = useTranslations("winback.lost");
  const [v, setV] = useState<LostPick>({ code: null, note: "" });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("title", { stage: stageName })}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!v.code) return;
            onConfirm(v);
            setV({ code: null, note: "" });
          }}
        >
          <p className="text-ink-soft text-[14px]">{t("why")}</p>
          <LostReasonFields value={v} onChange={setV} idPrefix="lost-dialog" />
          <Button type="submit" className="w-full" disabled={!v.code} data-testid="lost-confirm">
            {t("confirm")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
