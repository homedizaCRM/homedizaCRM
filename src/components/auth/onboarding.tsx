"use client";
import { hardNavigate } from "@/lib/navigate";
import { Building, ChevronRight } from "lucide-react";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { createFirm, switchTenant } from "@/server/actions/account";
import type { ActionResult } from "@/server/ops/errors";
import { fieldError } from "@/lib/action-client";

export function CreateFirmForm() {
  const t = useTranslations("onboarding");
  const te = useTranslations("errors");
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await createFirm({ name: String(f.get("name")), city: String(f.get("city")) });
          setRes(r);
          if (r.ok) {
            // /mfa sends people on to /today while two-step sign-in is parked.
            hardNavigate("/mfa");
          }
        });
      }}
    >
      <Field label={t("firmName")} htmlFor="firm-name" error={fieldError(res, "name")}>
        <Input id="firm-name" name="name" required minLength={2} placeholder="Sabarmati Realty" />
      </Field>
      <Field label={t("city")} htmlFor="firm-city">
        <Input id="firm-city" name="city" required defaultValue="Ahmedabad" />
      </Field>
      {res && !res.ok && !res.error.fieldErrors ? (
        <Alert tone="error">{te(res.error.code)}</Alert>
      ) : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("create")}
      </Button>
    </form>
  );
}

export function FirmPicker({ firms }: { firms: { id: string; name: string; role: string }[] }) {
  const tr = useTranslations("roles");
  const [pending, start] = useTransition();
  return (
    <ul className="space-y-2">
      {firms.map((f) => (
        <li key={f.id}>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await switchTenant({ tenantId: f.id });
                hardNavigate("/today");
              })
            }
            className="glass-inset lift flex min-h-14 w-full items-center gap-3 rounded-[16px] px-4 text-left"
          >
            <Building className="text-brand-700 size-5" aria-hidden />
            <span className="flex-1">
              <span className="text-brand-900 block font-medium">{f.name}</span>
              <span className="text-ink-muted block text-[12px]">{tr(f.role as never)}</span>
            </span>
            <ChevronRight className="text-ink-muted size-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
