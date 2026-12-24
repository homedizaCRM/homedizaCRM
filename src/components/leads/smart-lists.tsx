"use client";
import { BookmarkPlus, Users, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { createSmartListAction, deleteSmartListAction } from "@/server/actions/followups";
import { cn } from "@/lib/cn";
import { useRun } from "@/components/crm/use-run";

export type SmartListItem = {
  id: string;
  name: string;
  filters: Record<string, string>;
  shared: boolean;
};

/** Saved filter sets as one-click chips above the lead list. */
export function SmartLists({
  lists,
  active,
  canShare,
  current,
  onPick,
}: {
  lists: SmartListItem[];
  active: string | undefined;
  canShare: boolean;
  current: Record<string, string>;
  onPick: (id: string | null) => void;
}) {
  const t = useTranslations("leads.lists");
  const { run, pending, error } = useRun();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const canSave = Object.keys(current).length > 0 && !active;
  if (!lists.length && !canSave) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t("title")} role="group">
      {lists.map((l) => (
        <span
          key={l.id}
          className={cn(
            "inline-flex h-10 items-center gap-0.5 rounded-full pl-3.5 text-[13px] font-medium transition-colors",
            active === l.id ? "bg-mint/60 text-brand-900" : "glass-inset text-ink-soft",
          )}
        >
          <button
            type="button"
            aria-pressed={active === l.id}
            className="focus-visible:ring-brand-600 hover:text-brand-900 inline-flex h-10 items-center gap-1.5 rounded-full pr-1 last:pr-3.5 focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => onPick(active === l.id ? null : l.id)}
          >
            {l.shared ? <Users className="size-3.5" aria-hidden /> : null}
            {l.name}
          </button>
          {!l.shared || canShare ? (
            <button
              type="button"
              aria-label={t("delete", { name: l.name })}
              disabled={pending}
              className="hover:bg-brand-50 focus-visible:ring-brand-600 inline-flex size-10 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
              onClick={() =>
                confirm(t("deleteConfirm")) &&
                run(
                  () => deleteSmartListAction({ listId: l.id }),
                  () => active === l.id && onPick(null),
                )
              }
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </span>
      ))}
      {canSave ? (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          <BookmarkPlus aria-hidden /> {t("save")}
        </Button>
      ) : null}
      {error ? <span className="text-[12px] text-rose-700">{error}</span> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("save")}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => createSmartListAction({ name, filters: current, shared }),
                () => {
                  setOpen(false);
                  setName("");
                },
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label={t("name")} htmlFor="list-name">
              <Input
                id="list-name"
                value={name}
                maxLength={40}
                required
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {canShare ? (
              <label className="flex min-h-10 items-center justify-between text-[14px]">
                <span className="text-ink">{t("shared")}</span>
                <Switch checked={shared} onCheckedChange={setShared} aria-label={t("shared")} />
              </label>
            ) : null}
            <Button type="submit" className="w-full" disabled={pending || name.trim().length < 2}>
              {t("save")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
