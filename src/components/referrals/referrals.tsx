"use client";
import {
  Copy,
  Gift,
  HeartHandshake,
  Link2,
  Share2,
  Trophy,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { EmptyState, KpiCard } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  referralAttachAction,
  referralLinkAction,
  referralRemoveAction,
  referralRevokeAction,
  referralSettingsAction,
  rewardCancelAction,
  rewardPayAction,
} from "@/server/actions/referrals";
import type { LeadReferralData, ReferralsData, RewardsData } from "@/server/queries/referrals";
import { formatDate, formatINR, istDateKey } from "@/lib/format";
import type { RewardStatus } from "@/lib/referrals";

const inr = (paise: string) => formatINR(BigInt(paise));

const STATUS_TONE: Record<RewardStatus, ChipTone> = {
  earned: "amber",
  paid: "emerald",
  cancelled: "rose",
};

/** "₹25,000" or "Gift: Gold coin". */
function useRewardText() {
  const t = useTranslations("referrals");
  return (r: { kind: string; amountPaise: string; note: string | null }) =>
    r.kind === "gift" ? t("gift", { note: r.note ?? "" }) : inr(r.amountPaise);
}

// ---- Overview page ---------------------------------------------------------------------------------

export function ReferralsPanel({
  data,
  rewards,
}: {
  data: ReferralsData | null;
  rewards: RewardsData | null;
}) {
  const t = useTranslations("referrals");
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data ? (
          <>
            <KpiCard icon={Users} label={t("kpi.referrers")} value={data.totals.referrers} />
            <KpiCard icon={UserPlus} label={t("kpi.friends")} value={data.totals.friends} />
            <KpiCard icon={Trophy} label={t("kpi.booked")} value={data.totals.booked} />
          </>
        ) : null}
        {rewards ? (
          <KpiCard icon={Wallet} label={t("kpi.owed")} value={inr(rewards.owedPaise)} />
        ) : null}
      </div>
      {rewards ? <RewardsList rewards={rewards} /> : null}
      {data ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <ReferrersTable data={data} />
          <div className="space-y-6">
            <FriendsList data={data} />
            {data.can.settings ? <ReferralSettingsCard s={data.settings} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ReferrersTable({ data }: { data: ReferralsData }) {
  const t = useTranslations("referrals");
  return (
    <Card className="self-start p-5" data-testid="referrers">
      <h2 className="text-ink mb-3 text-xl font-semibold tracking-tight">{t("referrersTitle")}</h2>
      {data.referrers.length === 0 ? (
        <EmptyState icon={HeartHandshake} title={t("referrersEmpty")} />
      ) : (
        <>
          {/* Desktop: a plain table (no blur on long lists). */}
          <table className="hidden w-full text-[14px] md:table">
            <thead>
              <tr className="text-ink-muted border-line border-b text-left text-[12px]">
                <th className="py-2 font-medium">{t("cols.buyer")}</th>
                <th className="py-2 font-medium">{t("cols.code")}</th>
                <th className="py-2 text-right font-medium">{t("cols.friends")}</th>
                <th className="py-2 text-right font-medium">{t("cols.booked")}</th>
                <th className="py-2 text-right font-medium">{t("cols.toPay")}</th>
                <th className="py-2 text-right font-medium">{t("cols.paid")}</th>
              </tr>
            </thead>
            <tbody>
              {data.referrers.map((r) => (
                <tr
                  key={r.id}
                  className="border-line border-b last:border-0"
                  data-testid="referrer-row"
                >
                  <td className="py-2.5">
                    <Link
                      href={`/leads/${r.leadId}`}
                      className="tap-area text-brand-900 font-medium hover:underline"
                    >
                      {r.name}
                    </Link>
                    {r.ownerName ? (
                      <span className="text-ink-muted block text-[12px]">{r.ownerName}</span>
                    ) : null}
                  </td>
                  <td className="py-2.5 font-mono text-[13px]">
                    {r.code}
                    {!r.active ? (
                      <span className="text-ink-muted ml-2 font-sans text-[11px]">
                        {t("linkOff")}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">{r.friends}</td>
                  <td className="py-2.5 text-right tabular-nums">{r.booked}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {r.earnedPaise !== "0" ? inr(r.earnedPaise) : "—"}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {r.paidPaise !== "0" ? inr(r.paidPaise) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Phones: cards. */}
          <ul className="space-y-2 md:hidden">
            {data.referrers.map((r) => (
              <li key={r.id} className="glass-inset rounded-xl p-3 text-[14px]">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/leads/${r.leadId}`} className="tap-area text-brand-900 font-medium">
                    {r.name}
                  </Link>
                  <span className="font-mono text-[13px]">{r.code}</span>
                </div>
                <p className="text-ink-muted mt-1 text-[12px]">
                  {t("card.stats", { friends: r.friends, booked: r.booked })}
                  {r.earnedPaise !== "0" ? ` · ${t("cols.toPay")} ${inr(r.earnedPaise)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function FriendsList({ data }: { data: ReferralsData }) {
  const t = useTranslations("referrals");
  const tone: Record<string, ChipTone> = {
    open: "sky",
    won: "emerald",
    lost: "rose",
    booked: "emerald",
  };
  return (
    <Card className="p-5" data-testid="referred-friends">
      <h2 className="text-ink mb-3 text-xl font-semibold tracking-tight">{t("friendsTitle")}</h2>
      {data.friends.length === 0 ? (
        <p className="text-ink-muted text-[14px]">{t("friendsEmpty")}</p>
      ) : (
        <ul className="divide-line divide-y">
          {data.friends.map((f) => (
            <li
              key={f.leadId}
              className="flex items-center justify-between gap-3 py-2.5"
              data-testid="referred-friend"
            >
              <div className="min-w-0">
                <Link
                  href={`/leads/${f.leadId}`}
                  className="tap-area text-brand-900 font-medium hover:underline"
                >
                  {f.name}
                </Link>
                <p className="text-ink-muted text-[12px]">
                  {f.referrer ? t("referredBy", { name: f.referrer }) : null} · {t(`via.${f.via}`)}{" "}
                  · {formatDate(f.createdAt)}
                </p>
              </div>
              <StatusChip tone={tone[f.stage] ?? "neutral"}>{t(`stage.${f.stage}`)}</StatusChip>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- Rewards (Accounts) ----------------------------------------------------------------------------

type Reward = RewardsData["rewards"][number];

export function RewardsList({ rewards }: { rewards: RewardsData }) {
  const t = useTranslations("referrals");
  return (
    <Card className="p-5" data-testid="referral-rewards">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-ink text-xl font-semibold tracking-tight">{t("rewardsTitle")}</h2>
        {rewards.owedCount ? (
          <p className="text-ink-soft text-[13px]">
            {t("owedLine", { count: rewards.owedCount, amount: inr(rewards.owedPaise) })}
          </p>
        ) : null}
      </div>
      {rewards.rewards.length === 0 ? (
        <p className="text-ink-muted text-[14px]">{t("rewardsEmpty")}</p>
      ) : (
        <ul className="divide-line divide-y">
          {rewards.rewards.map((r) => (
            <RewardRow key={r.id} r={r} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function RewardRow({ r }: { r: Reward }) {
  const t = useTranslations("referrals");
  const reward = useRewardText();
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [mode, setMode] = useState<"pay" | "cancel" | null>(null);
  const [paidOn, setPaidOn] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const unit = [r.project, r.unit].filter(Boolean).join(" ");
  return (
    <li className="py-3" data-testid="referral-reward">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink font-medium">
            {r.referrer} <span className="text-ink-muted font-mono text-[12px]">{r.code}</span>
          </p>
          <p className="text-ink-muted text-[12px]">
            {t("rewardFor", { friend: r.friend, unit: unit || "—" })} · {formatDate(r.bookedOn)}
          </p>
          {r.status === "paid" && r.paidAt ? (
            <p className="text-ink-muted text-[12px]">
              {t("paidLine", { date: formatDate(r.paidAt) })}
              {r.paidRef ? ` · ${r.paidRef}` : ""}
            </p>
          ) : null}
          {r.status === "cancelled" && r.cancelReason ? (
            <p className="text-ink-muted text-[12px]">
              {t("cancelledLine", { reason: r.cancelReason })}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-brand-900 text-[15px] font-semibold tabular-nums">{reward(r)}</span>
          <StatusChip tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</StatusChip>
        </div>
      </div>
      {r.status === "earned" && !mode ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              setPaidOn(istDateKey(new Date()));
              setMode("pay");
            }}
            data-testid="reward-pay"
          >
            <Wallet aria-hidden /> {t("pay")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("cancel")}>
            {t("cancel")}
          </Button>
        </div>
      ) : null}
      {mode ? (
        <div className="glass-inset mt-3 space-y-3 rounded-xl p-3">
          {error ? <Alert tone="error">{error}</Alert> : null}
          {mode === "pay" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("paidOn")} htmlFor={`paid-${r.id}`} error={fieldErr("paidOn")}>
                  <Input
                    id={`paid-${r.id}`}
                    type="date"
                    value={paidOn}
                    onChange={(e) => setPaidOn(e.target.value)}
                  />
                </Field>
                <Field label={t("reference")} htmlFor={`ref-${r.id}`} hint={t("referenceHint")}>
                  <Input
                    id={`ref-${r.id}`}
                    maxLength={80}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={pending}
                  data-testid="reward-pay-save"
                  onClick={() =>
                    run(
                      () =>
                        rewardPayAction({ rewardId: r.id, paidOn, reference: reference || null }),
                      () => {
                        setMode(null);
                        router.refresh();
                      },
                    )
                  }
                >
                  {t("savePaid")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
                  ✕<span className="sr-only">{t("cancel")}</span>
                </Button>
              </div>
            </>
          ) : (
            <>
              <Field label={t("cancelReason")} htmlFor={`why-${r.id}`} error={fieldErr("reason")}>
                <Input
                  id={`why-${r.id}`}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pending}
                  onClick={() =>
                    run(
                      () => rewardCancelAction({ rewardId: r.id, reason }),
                      () => {
                        setMode(null);
                        router.refresh();
                      },
                    )
                  }
                >
                  {t("cancelSave")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
                  ✕<span className="sr-only">{t("cancel")}</span>
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

// ---- Settings --------------------------------------------------------------------------------------

function ReferralSettingsCard({ s }: { s: ReferralsData["settings"] }) {
  const t = useTranslations("referrals.settings");
  const reward = useRewardText();
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [enabled, setEnabled] = useState(s.enabled);
  const [kind, setKind] = useState(s.kind);
  const [amount, setAmount] = useState(String(Number(BigInt(s.amountPaise) / 100n)));
  const [note, setNote] = useState(s.note ?? "");
  const [saved, setSaved] = useState(false);
  return (
    <Card className="space-y-3 p-5" data-testid="referral-settings">
      <h2 className="text-ink text-xl font-semibold tracking-tight">{t("title")}</h2>
      <p className="text-ink-soft text-[13px]">
        {s.enabled ? t("now", { reward: reward(s) }) : t("off")}
      </p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <label className="flex items-center gap-2.5 text-[14px]">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="accent-brand-800 size-4"
        />
        {t("enabled")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("kind")} htmlFor="rs-kind">
          <Select
            id="rs-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="cash">{t("cash")}</option>
            <option value="gift">{t("gift")}</option>
          </Select>
        </Field>
        {kind === "cash" ? (
          <Field label={t("amount")} htmlFor="rs-amount" error={fieldErr("amountRupees")}>
            <Input
              id="rs-amount"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
            />
          </Field>
        ) : (
          <Field label={t("note")} htmlFor="rs-note" hint={t("noteHint")} error={fieldErr("note")}>
            <Input
              id="rs-note"
              maxLength={80}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          loading={pending}
          onClick={() =>
            run(
              () =>
                referralSettingsAction({
                  enabled,
                  kind,
                  amountRupees: kind === "cash" ? Number(amount || 0) : 0,
                  note: kind === "gift" ? note : null,
                }),
              () => {
                setSaved(true);
                router.refresh();
              },
            )
          }
        >
          {t("save")}
        </Button>
        {saved && !pending ? (
          <span className="text-brand-700 text-[13px]">{t("saved")}</span>
        ) : null}
      </div>
    </Card>
  );
}

// ---- Lead card -------------------------------------------------------------------------------------

export function LeadReferralCard({
  leadId,
  name,
  data,
}: {
  leadId: string;
  name: string;
  data: LeadReferralData;
}) {
  const t = useTranslations("referrals.card");
  const reward = useRewardText();
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const own = data.own;
  const by = data.referredBy;
  if (!data.enabled && !own && !by) return null;
  return (
    <Card className="space-y-3 p-5" data-testid="lead-referral">
      <h2 className="text-ink flex items-center gap-2 text-[15px] font-semibold">
        <HeartHandshake className="text-brand-700 size-4" aria-hidden /> {t("title")}
      </h2>
      {error ? <Alert tone="error">{error}</Alert> : null}

      {own ? (
        <div className="space-y-2" data-testid="referral-own">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-ink-muted text-[12px]">{t("code")}</span>
            <span
              className="text-brand-900 font-mono text-[22px] font-semibold tracking-wider"
              data-testid="referral-code"
            >
              {own.code}
            </span>
          </div>
          <p className="text-ink-muted text-[12px]">
            {t("stats", { friends: own.friends, booked: own.booked })}
          </p>
          {own.url ? (
            <>
              <Input
                readOnly
                value={own.url}
                aria-label={t("copy")}
                data-testid="referral-url"
                className="text-[12px]"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(own.url!).catch(() => undefined);
                    setCopied(true);
                  }}
                >
                  <Copy aria-hidden /> {copied ? t("copied") : t("copy")}
                </Button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(t("shareText", { url: own.url }))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-whatsapp focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-white transition hover:brightness-95 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]"
                >
                  <Share2 className="size-4" aria-hidden /> {t("share")}
                </a>
                {data.can.act ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      confirm(t("revokeConfirm")) &&
                      run(
                        () => referralRevokeAction({ referrerId: own.id }),
                        () => router.refresh(),
                      )
                    }
                  >
                    {t("revoke")}
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <p className="text-ink-muted text-[13px]">{t("linkOff")}</p>
              {data.can.act && data.enabled ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pending}
                  onClick={() =>
                    run(
                      () => referralLinkAction({ leadId }),
                      () => router.refresh(),
                    )
                  }
                >
                  <Link2 aria-hidden /> {t("newLink")}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : data.can.act && data.enabled ? (
        <div className="space-y-2">
          <p className="text-ink-soft text-[13px]">
            {t("intro", { name: name.split(" ")[0] ?? name, reward: reward(data.reward) })}
          </p>
          <Button
            size="sm"
            loading={pending}
            data-testid="referral-make"
            onClick={() =>
              run(
                () => referralLinkAction({ leadId }),
                () => router.refresh(),
              )
            }
          >
            <Gift aria-hidden /> {t("make")}
          </Button>
        </div>
      ) : !data.enabled ? (
        <p className="text-ink-muted text-[13px]">{t("off")}</p>
      ) : null}
      {by ? (
        <div className="glass-inset rounded-xl p-3 text-[13px]" data-testid="referred-by">
          <p className="text-ink font-medium">{t("referredBy", { name: by.name })}</p>
          <p className="text-ink-muted">{t("codeLine", { code: by.code })}</p>
          {by.rewards.map((r, i) => (
            <p key={i} className="mt-1">
              <StatusChip tone={STATUS_TONE[r.status]}>{t(`reward.${r.status}`)}</StatusChip>
            </p>
          ))}
          <div className="mt-2 flex flex-wrap gap-3">
            {by.leadId ? (
              <Link
                href={`/leads/${by.leadId}`}
                className="tap-area text-brand-800 hover:underline"
              >
                {t("openLead")}
              </Link>
            ) : null}
            {data.can.act && !by.rewards.some((r) => r.status !== "cancelled") ? (
              <button
                type="button"
                className="text-ink-muted hover:text-ink underline-offset-2 hover:underline"
                disabled={pending}
                onClick={() =>
                  confirm(t("removeConfirm")) &&
                  run(
                    () => referralRemoveAction({ leadId }),
                    () => router.refresh(),
                  )
                }
              >
                {t("remove")}
              </button>
            ) : null}
          </div>
        </div>
      ) : data.can.act && data.enabled ? (
        <div className="border-line space-y-1.5 border-t pt-3">
          <label htmlFor="ref-code" className="text-ink text-[13px] font-medium">
            {t("add")}
          </label>
          <div className="flex gap-2">
            <Input
              id="ref-code"
              value={code}
              maxLength={12}
              autoCapitalize="characters"
              aria-describedby="ref-code-hint"
              aria-label={t("codeLabel")}
              className="font-mono uppercase"
              onChange={(e) => setCode(e.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              className="h-10 shrink-0"
              disabled={code.trim().length < 4}
              loading={pending}
              data-testid="referral-attach"
              onClick={() =>
                run(
                  () => referralAttachAction({ leadId, code }),
                  () => {
                    setCode("");
                    router.refresh();
                  },
                )
              }
            >
              {t("addButton")}
            </Button>
          </div>
          <p id="ref-code-hint" className="text-ink-muted text-[12px]">
            {fieldErr("code") ?? t("addHint")}
          </p>
        </div>
      ) : null}
    </Card>
  );
}

// ---- /design sample --------------------------------------------------------------------------------

export function ReferralsSample() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <LeadReferralCard
        leadId="00000000-0000-7000-8000-000000000001"
        name="Rohan Bhatt"
        data={{
          enabled: true,
          reward: { kind: "cash", amountPaise: "2500000", note: null },
          own: {
            id: "x",
            code: "RB7K2Q",
            url: "https://crm.example.com/r/sample",
            friends: 3,
            booked: 1,
          },
          referredBy: null,
          can: { act: false },
        }}
      />
      <RewardsList
        rewards={{
          owedPaise: "2500000",
          owedCount: 1,
          rewards: [
            {
              id: "r1",
              kind: "cash",
              amountPaise: "2500000",
              note: null,
              status: "earned",
              createdAt: new Date("2026-12-10T06:30:00Z"),
              paidAt: null,
              paidRef: null,
              cancelReason: null,
              referrer: "Rohan Bhatt",
              code: "RB7K2Q",
              friend: "Meera Kapadia",
              unit: "B-702",
              project: "Skyline Heights",
              bookedOn: "2026-12-09",
            },
          ],
        }}
      />
    </div>
  );
}
