"use client";
import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { publishPrivacyNotice, updateRetention } from "@/server/actions/settings";
import type { ActionResult } from "@/server/ops/errors";
import { formatDate } from "@/lib/format";

type Retention = {
  closedLeadsMonths: number;
  rawInboundPayloadMonths: number;
  callRecordingsMonths: number;
  auditLogMonths: number;
};
type Notice = { id: string; version: number; body: string; publishedAt: Date | null };

export function PrivacyPanel({
  notices,
  retention,
  canManage,
}: {
  notices: Notice[];
  retention: Retention;
  canManage: boolean;
}) {
  const t = useTranslations("settings.privacy");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult<unknown>>) =>
    start(async () => {
      const r = await fn();
      setMsg(
        r.ok
          ? { tone: "success", text: tc("saved") }
          : {
              tone: "error",
              text: r.error.fieldErrors
                ? (Object.values(r.error.fieldErrors).flat()[0] ?? te(r.error.code))
                : te(r.error.code),
            },
      );
      router.refresh();
    });
  const current = notices[0];
  const keys = [
    "closedLeadsMonths",
    "rawInboundPayloadMonths",
    "callRecordingsMonths",
    "auditLogMonths",
  ] as const;

  return (
    <div className="space-y-6">
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("noticeTitle")}</CardTitle>
              <CardDescription>{t("noticeBody")}</CardDescription>
            </div>
          </CardHeader>
          <CardBody>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const body = String(new FormData(e.currentTarget).get("body"));
                run(() => publishPrivacyNotice({ body }));
              }}
            >
              <Textarea
                name="body"
                aria-label={t("noticeTitle")}
                defaultValue={current?.body}
                rows={8}
                disabled={!canManage || pending}
              />
              {canManage ? (
                <Button type="submit" loading={pending}>
                  {t("publish")}
                </Button>
              ) : null}
            </form>
            <ul className="mt-5 space-y-2">
              {notices.map((n) => (
                <li key={n.id} className="text-ink-soft flex items-center gap-2 text-[13px]">
                  <FileText className="text-brand-600 size-4" aria-hidden />
                  {t("version", { version: n.version })}
                  {n.publishedAt ? (
                    <span className="text-ink-muted">
                      · {t("published", { date: formatDate(n.publishedAt) })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("retentionTitle")}</CardTitle>
              <CardDescription>{t("retentionBody")}</CardDescription>
            </div>
          </CardHeader>
          <CardBody>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const v = Object.fromEntries(keys.map((k) => [k, Number(f.get(k))])) as Retention;
                run(() => updateRetention(v));
              }}
            >
              {keys.map((k) => (
                <Field key={k} label={t(k)} htmlFor={k}>
                  <Input
                    id={k}
                    name={k}
                    type="number"
                    min={k === "auditLogMonths" ? 12 : 1}
                    max={240}
                    defaultValue={retention[k]}
                    disabled={!canManage || pending}
                  />
                </Field>
              ))}
              {canManage ? (
                <div className="sm:col-span-2">
                  <Button type="submit" loading={pending}>
                    {tc("save")}
                  </Button>
                </div>
              ) : null}
            </form>
            <p className="text-ink-muted mt-5 text-[12px]">{t("runbook")}</p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
