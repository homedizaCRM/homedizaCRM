"use client";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { updateFirmProfile } from "@/server/actions/settings";
import type { ActionResult } from "@/server/ops/errors";
import { fieldError } from "@/lib/action-client";
import { GST_STATE_CODES } from "@/lib/gst";

type Firm = {
  name: string;
  legalName: string | null;
  gstin: string | null;
  stateCode: string;
  city: string;
  address: string | null;
  reraAgentNumber: string | null;
  invoicePrefix: string;
};

export function FirmForm({ firm, canEdit }: { firm: Firm; canEdit: boolean }) {
  const t = useTranslations("settings.firm");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const [pending, start] = useTransition();
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("body")}</CardDescription>
        </div>
      </CardHeader>
      <CardBody>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const v = (k: string) => String(f.get(k) ?? "");
            start(async () =>
              setRes(
                await updateFirmProfile({
                  name: v("name"),
                  legalName: v("legalName"),
                  gstin: v("gstin"),
                  stateCode: v("stateCode"),
                  city: v("city"),
                  address: v("address"),
                  reraAgentNumber: v("reraAgentNumber"),
                  invoicePrefix: v("invoicePrefix"),
                }),
              ),
            );
          }}
        >
          <fieldset disabled={!canEdit || pending} className="contents">
            <Field label={t("name")} htmlFor="name" error={fieldError(res, "name")}>
              <Input id="name" name="name" defaultValue={firm.name} required />
            </Field>
            <Field label={t("legalName")} htmlFor="legalName" error={fieldError(res, "legalName")}>
              <Input id="legalName" name="legalName" defaultValue={firm.legalName ?? ""} />
            </Field>
            <Field label={t("gstin")} htmlFor="gstin" error={fieldError(res, "gstin")}>
              <Input
                id="gstin"
                name="gstin"
                defaultValue={firm.gstin ?? ""}
                placeholder="24ABCDE1234F1Z5"
                className="uppercase"
              />
            </Field>
            <Field label={t("state")} htmlFor="stateCode">
              <Select id="stateCode" name="stateCode" defaultValue={firm.stateCode}>
                {Object.entries(GST_STATE_CODES).map(([code, name]) => (
                  <option key={code} value={code}>
                    {code} · {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("city")} htmlFor="city" error={fieldError(res, "city")}>
              <Input id="city" name="city" defaultValue={firm.city} required />
            </Field>
            <Field label={t("rera")} htmlFor="reraAgentNumber">
              <Input
                id="reraAgentNumber"
                name="reraAgentNumber"
                defaultValue={firm.reraAgentNumber ?? ""}
                placeholder="AG/GJ/AHMEDABAD/…"
              />
            </Field>
            <Field
              label={t("invoicePrefix")}
              htmlFor="invoicePrefix"
              hint={t("invoicePrefixHint")}
              error={fieldError(res, "invoicePrefix")}
            >
              <Input
                id="invoicePrefix"
                name="invoicePrefix"
                defaultValue={firm.invoicePrefix}
                maxLength={3}
                required
                className="uppercase"
              />
            </Field>
            <Field label={t("address")} htmlFor="address" className="sm:col-span-2">
              <Input id="address" name="address" defaultValue={firm.address ?? ""} />
            </Field>
          </fieldset>
          <div className="flex items-center gap-3 sm:col-span-2">
            {canEdit ? (
              <Button type="submit" loading={pending}>
                {tc("save")}
              </Button>
            ) : null}
            {res?.ok ? (
              <span className="text-[13px] text-emerald-700" role="status">
                {tc("saved")}
              </span>
            ) : null}
            {res && !res.ok && !res.error.fieldErrors ? (
              <Alert tone="error">{te(res.error.code)}</Alert>
            ) : null}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
