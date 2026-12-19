"use client";
import { Laptop, ShieldCheck, Smartphone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { revokeOtherSessions, revokeSession, updateProfile } from "@/server/actions/account";
import { updateSecuritySettings } from "@/server/actions/settings";
import type { ActionResult } from "@/server/ops/errors";
import { formatDateTime } from "@/lib/format";

type Device = {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastActiveAt: Date;
  current: boolean;
};

function deviceName(ua: string | null, unknown: string) {
  if (!ua) return unknown;
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS/i.test(ua)
          ? "macOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  return [browser, os].filter(Boolean).join(" on ") || unknown;
}

export function SecurityPanel({
  name,
  mfaEnrolled,
  mfaRequired,
  mfaAvailable = true,
  idleTimeoutMinutes,
  canManageFirm,
  devices,
}: {
  name: string;
  mfaEnrolled: boolean;
  mfaRequired: boolean;
  /** False while two-step sign-in is parked (MFA_MODE=off): the card is hidden. */
  mfaAvailable?: boolean;
  idleTimeoutMinutes: number;
  canManageFirm: boolean;
  devices: Device[];
}) {
  const t = useTranslations("settings.security");
  const tm = useTranslations("mfa");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult<unknown>>) =>
    start(async () => {
      const r = await fn();
      setMsg(
        r.ok ? { tone: "success", text: tc("saved") } : { tone: "error", text: te(r.error.code) },
      );
      router.refresh();
    });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {msg ? (
        <Alert tone={msg.tone} className="lg:col-span-2">
          {msg.text}
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{t("profileTitle")}</CardTitle>
        </CardHeader>
        <CardBody>
          <form
            className="flex items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const v = String(new FormData(e.currentTarget).get("name"));
              run(() => updateProfile({ name: v }));
            }}
          >
            <Field label={t("yourName")} htmlFor="profile-name" className="flex-1">
              <Input id="profile-name" name="name" defaultValue={name} required minLength={2} />
            </Field>
            <Button type="submit" loading={pending}>
              {tc("save")}
            </Button>
          </form>
        </CardBody>
      </Card>

      {mfaAvailable ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("mfaTitle")}</CardTitle>
              <CardDescription>
                {mfaRequired ? t("mfaRequired") : tm("optionalBody")}
              </CardDescription>
            </div>
            <StatusChip tone={mfaEnrolled ? "emerald" : "amber"}>
              {mfaEnrolled ? tm("enabled") : tm("disabled")}
            </StatusChip>
          </CardHeader>
          <CardBody>
            <Button asChild variant={mfaEnrolled ? "secondary" : "primary"}>
              <Link href="/mfa?setup=1">
                <ShieldCheck aria-hidden /> {tm("start")}
              </Link>
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {canManageFirm ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("idleTitle")}</CardTitle>
              <CardDescription>{t("idleBody")}</CardDescription>
            </div>
          </CardHeader>
          <CardBody>
            <form
              className="flex items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const v = Number(new FormData(e.currentTarget).get("idle"));
                run(() => updateSecuritySettings({ idleTimeoutMinutes: v }));
              }}
            >
              <Field label={t("minutes")} htmlFor="idle" className="w-40">
                <Input
                  id="idle"
                  name="idle"
                  type="number"
                  min={5}
                  max={480}
                  defaultValue={idleTimeoutMinutes}
                  required
                />
              </Field>
              <Button type="submit" loading={pending}>
                {tc("save")}
              </Button>
            </form>
          </CardBody>
        </Card>
      ) : null}

      <Card className="lg:col-span-2">
        <CardHeader>
          <div>
            <CardTitle>{t("devicesTitle")}</CardTitle>
            <CardDescription>{t("devicesBody")}</CardDescription>
          </div>
          {devices.length > 1 ? (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => run(() => revokeOtherSessions({}))}
            >
              {t("signOutOthers")}
            </Button>
          ) : null}
        </CardHeader>
        <CardBody>
          <ul className="divide-line/70 divide-y">
            {devices.map((d) => {
              const mobile = /Android|iPhone|iPad/i.test(d.userAgent ?? "");
              const Icon = mobile ? Smartphone : Laptop;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="bg-brand-50 text-brand-700 inline-flex size-10 items-center justify-center rounded-full">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-ink text-[14px] font-medium">
                      {deviceName(d.userAgent, t("unknownDevice"))}{" "}
                      {d.current ? (
                        <StatusChip tone="emerald" className="ml-1">
                          {t("thisDevice")}
                        </StatusChip>
                      ) : null}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {[d.ipAddress, t("lastActive", { date: formatDateTime(d.lastActiveAt) })]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  {!d.current ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => run(() => revokeSession({ sessionId: d.id }))}
                    >
                      {t("signOut")}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
