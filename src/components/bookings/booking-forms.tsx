"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  cancelBookingAction,
  createBookingAction,
  deleteCommissionRuleAction,
  saveCommissionRuleAction,
  updateBookingAction,
} from "@/server/actions/bookings";
import type { BookingOptions, CommissionRuleData } from "@/server/queries/bookings";
import { formatINR } from "@/lib/format";
import { formatBps } from "@/lib/pricing";
import { LOAN_STATUSES, PAYMENT_MODES, type LoanStatus } from "./chips";

const wide = "max-h-[90vh] max-w-2xl overflow-y-auto";

// ---- New booking -----------------------------------------------------------------------------------

export function NewBookingButton({
  options,
  today,
  leadId,
  unitId,
  autoOpen = false,
}: {
  options: BookingOptions;
  today: string;
  leadId?: string;
  /** M13: "Book this flat" on the tower map opens the form with the flat chosen. */
  unitId?: string | undefined;
  autoOpen?: boolean;
}) {
  const t = useTranslations("bookings");
  const [open, setOpen] = useState(autoOpen);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> {t("new")}
      </Button>
      {open ? (
        <BookingDialog
          options={options}
          today={today}
          leadId={leadId}
          unitId={unitId}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

function BookingDialog({
  options,
  today,
  leadId,
  unitId,
  onOpenChange,
}: {
  options: BookingOptions;
  today: string;
  leadId?: string | undefined;
  unitId?: string | undefined;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.form");
  const tm = useTranslations("bookings.modes");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const initialLead = options.leads.find((l) => l.id === leadId);
  const initialUnit = options.units.find((u) => u.id === unitId);
  const [f, setF] = useState({
    leadId: initialLead?.id ?? "",
    unitId: initialUnit?.id ?? "",
    projectId: "",
    bookedOn: today,
    agreementValue: initialUnit?.pricePaise ? typedAmount(initialUnit.pricePaise) : "",
    commissionPercent: "",
    ownerId: initialLead?.ownerId ?? "",
    notes: "",
    tokenAmount: "",
    tokenMode: "neft",
    tokenReference: "",
  });
  const [tentative, setTentative] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const unit = options.units.find((u) => u.id === f.unitId);
  const unitLabel = (u: BookingOptions["units"][number]) =>
    [
      u.projectName ?? u.society,
      u.towerName ? `${u.towerName} · ${u.unitNumber}` : u.unitNumber,
      u.bhk ? `${u.bhk} BHK` : null,
      u.pricePaise !== null ? formatINR(u.pricePaise) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("title")} className={wide}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() =>
              createBookingAction({
                leadId: f.leadId,
                unitId: f.unitId || null,
                projectId: f.unitId ? null : f.projectId || null,
                bookedOn: f.bookedOn,
                agreementValue: f.agreementValue,
                commissionPercent: f.commissionPercent,
                ownerId: f.ownerId || null,
                notes: f.notes,
                tokenAmount: f.tokenAmount,
                tokenMode: PAYMENT_MODES.find((m) => m === f.tokenMode) ?? "other",
                tokenReference: f.tokenReference,
                tentative,
              }).then((r) => {
                if (r.ok) router.push(`/bookings/${r.data.id}`);
                return r;
              }),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("lead")} htmlFor="bk-lead" error={fieldErr("leadId")}>
            <Select
              id="bk-lead"
              required
              value={f.leadId}
              onChange={(e) => {
                const l = options.leads.find((x) => x.id === e.target.value);
                setF((s) => ({ ...s, leadId: e.target.value, ownerId: l?.ownerId ?? s.ownerId }));
              }}
            >
              <option value="">{options.leads.length ? t("pickLead") : t("noLeads")}</option>
              {options.leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("unit")} htmlFor="bk-unit" error={fieldErr("unitId")}>
            <Select
              id="bk-unit"
              value={f.unitId}
              onChange={(e) => {
                const u = options.units.find((x) => x.id === e.target.value);
                setF((s) => ({
                  ...s,
                  unitId: e.target.value,
                  agreementValue:
                    s.agreementValue || (u?.pricePaise ? typedAmount(u.pricePaise) : ""),
                }));
              }}
            >
              <option value="">{t("noUnit")}</option>
              {options.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {unitLabel(u)}
                </option>
              ))}
            </Select>
          </Field>
          {!unit ? (
            <Field label={t("project")} htmlFor="bk-project" error={fieldErr("projectId")}>
              <Select
                id="bk-project"
                value={f.projectId}
                onChange={(e) => set("projectId", e.target.value)}
              >
                <option value="">{t("noProject")}</option>
                {options.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("bookedOn")} htmlFor="bk-date" error={fieldErr("bookedOn")}>
              <Input
                id="bk-date"
                type="date"
                required
                value={f.bookedOn}
                onChange={(e) => set("bookedOn", e.target.value)}
              />
            </Field>
            <Field
              label={t("value")}
              htmlFor="bk-value"
              hint={t("valueHint")}
              error={fieldErr("agreementValue")}
            >
              <Input
                id="bk-value"
                required
                inputMode="decimal"
                value={f.agreementValue}
                onChange={(e) => set("agreementValue", e.target.value)}
              />
            </Field>
            <Field
              label={t("percent")}
              htmlFor="bk-pct"
              hint={t("percentHint")}
              error={fieldErr("commissionPercent")}
            >
              <Input
                id="bk-pct"
                inputMode="decimal"
                value={f.commissionPercent}
                onChange={(e) => set("commissionPercent", e.target.value)}
              />
            </Field>
            <Field label={t("owner")} htmlFor="bk-owner" error={fieldErr("ownerId")}>
              <Select
                id="bk-owner"
                value={f.ownerId}
                onChange={(e) => set("ownerId", e.target.value)}
              >
                {options.members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <fieldset className="glass-inset space-y-3 rounded-2xl p-4">
            <legend className="text-ink px-1 text-[13px] font-medium">{t("token")}</legend>
            <p className="text-ink-muted text-[12px]">{t("tokenHint")}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("tokenAmount")} htmlFor="bk-token" error={fieldErr("tokenAmount")}>
                <Input
                  id="bk-token"
                  inputMode="decimal"
                  value={f.tokenAmount}
                  onChange={(e) => set("tokenAmount", e.target.value)}
                />
              </Field>
              <Field label={t("mode")} htmlFor="bk-mode">
                <Select
                  id="bk-mode"
                  value={f.tokenMode}
                  onChange={(e) => set("tokenMode", e.target.value)}
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {tm(m)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("reference")} htmlFor="bk-ref" error={fieldErr("tokenReference")}>
                <Input
                  id="bk-ref"
                  maxLength={40}
                  value={f.tokenReference}
                  onChange={(e) => set("tokenReference", e.target.value)}
                />
              </Field>
            </div>
          </fieldset>
          <label className="glass-inset flex min-h-10 items-start justify-between gap-3 rounded-2xl p-4">
            <span>
              <span className="text-ink block text-[14px] font-medium">{t("tentative")}</span>
              <span className="text-ink-muted block text-[12px]">{t("tentativeHint")}</span>
            </span>
            <Switch
              checked={tentative}
              onCheckedChange={setTentative}
              aria-label={t("tentative")}
              data-testid="bk-tentative"
            />
          </label>
          <Field label={t("notes")} htmlFor="bk-notes" error={fieldErr("notes")}>
            <Textarea
              id="bk-notes"
              rows={2}
              maxLength={1000}
              value={f.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Edit / cancel booking -------------------------------------------------------------------------

export type BookingEditDraft = {
  bookingId: string;
  agreementValuePaise: bigint;
  commissionBps: number;
  bookedOn: string;
  ownerId: string | null;
  notes: string | null;
  agreementOn: string | null;
  possessionOn: string | null;
  loanBank: string | null;
  loanAmountPaise: bigint | null;
  loanStatus: LoanStatus | null;
  /** M25: with a loan file, the loan is edited there, not here. */
  hasLoanFile?: boolean;
};

export function EditBookingButton({
  b,
  members,
}: {
  b: BookingEditDraft;
  members: { userId: string; name: string }[];
}) {
  const t = useTranslations("bookings");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    agreementValue: typedAmount(b.agreementValuePaise),
    commissionPercent: formatBps(b.commissionBps),
    bookedOn: b.bookedOn,
    ownerId: b.ownerId ?? "",
    notes: b.notes ?? "",
    agreementOn: b.agreementOn ?? "",
    possessionOn: b.possessionOn ?? "",
    loanBank: b.loanBank ?? "",
    loanAmount: b.loanAmountPaise !== null ? typedAmount(b.loanAmountPaise) : "",
    loanStatus: b.loanStatus ?? "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {t("detail.edit")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("form.editTitle")}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  updateBookingAction({
                    bookingId: b.bookingId,
                    agreementValue: f.agreementValue,
                    commissionPercent: f.commissionPercent,
                    bookedOn: f.bookedOn,
                    ownerId: f.ownerId || null,
                    notes: f.notes,
                    agreementOn: f.agreementOn,
                    possessionOn: f.possessionOn,
                    loanBank: f.loanBank,
                    loanAmount: f.loanAmount,
                    loanStatus: LOAN_STATUSES.find((x) => x === f.loanStatus) ?? "",
                  }),
                () => setOpen(false),
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("form.value")} htmlFor="eb-value" error={fieldErr("agreementValue")}>
                <Input
                  id="eb-value"
                  required
                  value={f.agreementValue}
                  onChange={(e) => set("agreementValue", e.target.value)}
                />
              </Field>
              <Field
                label={t("form.percentEdit")}
                htmlFor="eb-pct"
                error={fieldErr("commissionPercent")}
              >
                <Input
                  id="eb-pct"
                  required
                  inputMode="decimal"
                  value={f.commissionPercent}
                  onChange={(e) => set("commissionPercent", e.target.value)}
                />
              </Field>
              <Field label={t("form.bookedOn")} htmlFor="eb-date" error={fieldErr("bookedOn")}>
                <Input
                  id="eb-date"
                  type="date"
                  required
                  value={f.bookedOn}
                  onChange={(e) => set("bookedOn", e.target.value)}
                />
              </Field>
              <Field label={t("form.owner")} htmlFor="eb-owner">
                <Select
                  id="eb-owner"
                  value={f.ownerId}
                  onChange={(e) => set("ownerId", e.target.value)}
                >
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <fieldset className="glass-inset space-y-3 rounded-2xl p-4">
              <legend className="text-ink px-1 text-[13px] font-medium">
                {t("form.datesTitle")}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t("form.agreementOn")}
                  htmlFor="eb-agr"
                  error={fieldErr("agreementOn")}
                >
                  <Input
                    id="eb-agr"
                    type="date"
                    value={f.agreementOn}
                    onChange={(e) => set("agreementOn", e.target.value)}
                  />
                </Field>
                <Field
                  label={t("form.possessionOn")}
                  htmlFor="eb-pos"
                  error={fieldErr("possessionOn")}
                >
                  <Input
                    id="eb-pos"
                    type="date"
                    value={f.possessionOn}
                    onChange={(e) => set("possessionOn", e.target.value)}
                  />
                </Field>
                {b.hasLoanFile ? (
                  <p className="text-ink-muted text-[13px] sm:col-span-2">{t("form.loanOnFile")}</p>
                ) : (
                  <>
                    <Field
                      label={t("form.loanBank")}
                      htmlFor="eb-bank"
                      error={fieldErr("loanBank")}
                    >
                      <Input
                        id="eb-bank"
                        maxLength={80}
                        value={f.loanBank}
                        onChange={(e) => set("loanBank", e.target.value)}
                      />
                    </Field>
                    <Field
                      label={t("form.loanAmount")}
                      htmlFor="eb-loan"
                      error={fieldErr("loanAmount")}
                    >
                      <Input
                        id="eb-loan"
                        inputMode="decimal"
                        value={f.loanAmount}
                        onChange={(e) => set("loanAmount", e.target.value)}
                      />
                    </Field>
                    <Field label={t("form.loanStatus")} htmlFor="eb-loanst">
                      <Select
                        id="eb-loanst"
                        value={f.loanStatus}
                        onChange={(e) => set("loanStatus", e.target.value)}
                      >
                        <option value="">{t("form.loanNone")}</option>
                        {LOAN_STATUSES.map((x) => (
                          <option key={x} value={x}>
                            {t(`loanStatus.${x}`)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </>
                )}
              </div>
            </fieldset>
            <Field label={t("form.notes")} htmlFor="eb-notes" error={fieldErr("notes")}>
              <Textarea
                id="eb-notes"
                rows={2}
                maxLength={1000}
                value={f.notes}
                onChange={(e) => set("notes", e.target.value)}
              />
            </Field>
            <Button type="submit" className="w-full" loading={pending}>
              {t("form.save")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CancelBookingButton({ bookingId }: { bookingId: string }) {
  const t = useTranslations("bookings.detail");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <>
      <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => setOpen(true)}>
        {t("cancel")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("cancelTitle")} description={t("cancelBody")}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => cancelBookingAction({ bookingId, reason }),
                () => setOpen(false),
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label={t("reason")} htmlFor="cb-reason" error={fieldErr("reason")}>
              <Input
                id="cb-reason"
                required
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => setOpen(false)}
              >
                {t("keep")}
              </Button>
              <Button type="submit" variant="danger" className="flex-1" loading={pending}>
                {t("confirmCancel")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ---- Commission rules ------------------------------------------------------------------------------

type Rule = CommissionRuleData["rows"][number];

export function CommissionRules({ data, today }: { data: CommissionRuleData; today: string }) {
  const t = useTranslations("bookings.rules");
  const { run, pending } = useRun();
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-ink-muted max-w-2xl text-[14px]">{t("subtitle")}</p>
        {data.can.manage ? (
          <Button variant="secondary" onClick={() => setEditing("new")}>
            <Plus aria-hidden /> {t("add")}
          </Button>
        ) : null}
      </div>
      {!data.rows.length ? (
        <p className="text-ink-muted glass-inset rounded-2xl p-5 text-[14px]">{t("empty")}</p>
      ) : (
        <ul className="divide-line divide-y rounded-[var(--radius-card)] border border-white/70 bg-white/80">
          {data.rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5">
              <div className="min-w-48 flex-1">
                <p className="text-ink font-medium">{r.projectName ?? r.developerName}</p>
                <p className="text-ink-muted text-[12px]">
                  {r.projectName ? r.developerName : t("anyProject")}
                  {r.note ? ` · ${r.note}` : ""}
                </p>
              </div>
              <span className="text-brand-900 text-[17px] font-semibold">
                {formatBps(r.percentBps)}
              </span>
              <span className="text-ink-muted text-[13px]">
                {t("col.from")} {r.effectiveFrom}
              </span>
              {data.can.manage ? (
                <span className="flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>
                    {t("edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-rose-700"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(t("deleteConfirm")))
                        run(() => deleteCommissionRuleAction({ ruleId: r.id }));
                    }}
                  >
                    {t("delete")}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <RuleDialog
          data={data}
          rule={editing === "new" ? null : editing}
          today={today}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function RuleDialog({
  data,
  rule,
  today,
  onOpenChange,
}: {
  data: CommissionRuleData;
  rule: Rule | null;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.rules");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    developerId: rule?.developerId ?? "",
    projectId: rule?.projectId ?? "",
    percent: rule ? formatBps(rule.percentBps) : "",
    effectiveFrom: rule?.effectiveFrom ?? today,
    note: rule?.note ?? "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const projects = useMemo(() => data.projects, [data.projects]);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={rule ? t("edit") : t("add")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveCommissionRuleAction({
                  ...(rule ? { id: rule.id } : {}),
                  developerId: f.projectId ? null : f.developerId || null,
                  projectId: f.projectId || null,
                  percent: f.percent,
                  effectiveFrom: f.effectiveFrom,
                  note: f.note,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("project")} htmlFor="cr-project" error={fieldErr("projectId")}>
            <Select
              id="cr-project"
              value={f.projectId}
              onChange={(e) => set("projectId", e.target.value)}
            >
              <option value="">{t("anyProject")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {!f.projectId ? (
            <Field label={t("developer")} htmlFor="cr-dev" error={fieldErr("developerId")}>
              <Select
                id="cr-dev"
                required
                value={f.developerId}
                onChange={(e) => set("developerId", e.target.value)}
              >
                <option value="">{t("anyDeveloper")}</option>
                {data.developers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("percent")} htmlFor="cr-pct" error={fieldErr("percent")}>
              <Input
                id="cr-pct"
                required
                inputMode="decimal"
                value={f.percent}
                onChange={(e) => set("percent", e.target.value)}
              />
            </Field>
            <Field label={t("from")} htmlFor="cr-from" error={fieldErr("effectiveFrom")}>
              <Input
                id="cr-from"
                type="date"
                required
                value={f.effectiveFrom}
                onChange={(e) => set("effectiveFrom", e.target.value)}
              />
            </Field>
          </div>
          <Field label={t("note")} htmlFor="cr-note" error={fieldErr("note")}>
            <Input
              id="cr-note"
              maxLength={200}
              value={f.note}
              onChange={(e) => set("note", e.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
