"use client";
import { useTranslations } from "next-intl";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { extendTrialAction, setCompedAction } from "@/server/actions/platform";
import type { BillingPhase } from "@/lib/billing";
import { formatDate, formatINRFull } from "@/lib/format";

export type FirmRow = {
  token: string;
  name: string;
  phase: BillingPhase;
  seats: number;
  trialEndsAt: Date;
  paidThrough: Date | null;
  monthlyTaxablePaise: bigint;
  createdAt: Date;
};

const TONE: Record<BillingPhase, ChipTone> = {
  trial: "sky",
  active: "emerald",
  grace: "amber",
  read_only: "rose",
  comped: "violet",
};

function Actions({ f }: { f: FirmRow }) {
  const t = useTranslations("platform");
  const { run, pending, error } = useRun();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {f.phase === "trial" || (f.phase !== "comped" && !f.paidThrough) ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => run(() => extendTrialAction({ firm: f.token, days: 7 }))}
        >
          {t("extend")}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => run(() => setCompedAction({ firm: f.token, comped: f.phase !== "comped" }))}
      >
        {f.phase === "comped" ? t("uncomp") : t("comp")}
      </Button>
    </div>
  );
}

function when(f: FirmRow, t: ReturnType<typeof useTranslations>) {
  if (f.phase === "comped") return "–";
  if (f.paidThrough) return t("paidThrough", { date: formatDate(f.paidThrough) });
  return t("trialEnds", { date: formatDate(f.trialEndsAt) });
}

export function PlatformFirms({ rows }: { rows: FirmRow[] }) {
  const t = useTranslations("platform");
  const tb = useTranslations("billing.phases");
  const paying = rows.filter((r) => r.phase === "active");
  const mrr = paying.reduce((s, r) => s + r.monthlyTaxablePaise, 0n);
  return (
    <div className="space-y-6">
      <dl className="grid gap-4 sm:grid-cols-3">
        {[
          [t("firms"), String(rows.length)],
          [t("paying"), String(paying.length)],
          [t("mrr"), formatINRFull(mrr)],
        ].map(([k, v]) => (
          <Card key={k} className="p-5">
            <dt className="text-ink-muted text-[12px]">{k}</dt>
            <dd className="text-brand-900 text-[22px] font-semibold">{v}</dd>
          </Card>
        ))}
      </dl>
      {!rows.length ? (
        <Card className="text-ink-soft p-6 text-[14px]">{t("empty")}</Card>
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{t("firm")}</TH>
                  <TH>{t("plan")}</TH>
                  <TH>{t("users")}</TH>
                  <TH>{t("dates")}</TH>
                  <TH>{t("monthly")}</TH>
                  <TH>
                    <span className="sr-only">{t("actions")}</span>
                  </TH>
                </tr>
              </THead>
              <TBody>
                {rows.map((f) => (
                  <TR key={f.token}>
                    <TD>
                      <div className="text-brand-900 font-medium">{f.name}</div>
                      <div className="text-ink-muted text-[12px]">
                        {t("since", { date: formatDate(f.createdAt) })}
                      </div>
                    </TD>
                    <TD>
                      <StatusChip tone={TONE[f.phase]}>{tb(f.phase)}</StatusChip>
                    </TD>
                    <TD>{f.seats}</TD>
                    <TD className="text-[13px]">{when(f, t)}</TD>
                    <TD>{f.phase === "comped" ? "–" : formatINRFull(f.monthlyTaxablePaise)}</TD>
                    <TD>
                      <Actions f={f} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="space-y-3 md:hidden">
            {rows.map((f) => (
              <li key={f.token}>
                <Card className="space-y-2 p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-brand-900 font-semibold">{f.name}</span>
                    <StatusChip tone={TONE[f.phase]}>{tb(f.phase)}</StatusChip>
                  </div>
                  <p className="text-ink-muted text-[13px]">
                    {t("cardMeta", { users: f.seats, when: when(f, t) })}
                  </p>
                  <Actions f={f} />
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-ink-muted text-[12px]">{t("note")}</p>
    </div>
  );
}
