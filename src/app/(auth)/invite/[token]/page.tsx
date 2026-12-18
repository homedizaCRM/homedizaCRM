import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AcceptInvite } from "@/components/auth/accept-invite";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { getUserContext } from "@/server/context";
import { getInvitePreview } from "@/server/queries/account";

export const metadata = { title: "Invite" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("invite");
  const tr = await getTranslations("roles");
  const preview = await getInvitePreview.run({ token }).catch(() => null);
  const user = await getUserContext({ allowPendingMfa: true }).catch(() => null);
  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">{t("title")}</h1>
      {!preview ? (
        <Alert tone="error" className="mt-4">
          {t("invalid")}
        </Alert>
      ) : (
        <>
          <p className="text-ink-soft mt-1 mb-6 text-[15px]">
            {t("body", { firm: preview.firm, role: tr(preview.role) })}
          </p>
          {user ? (
            <AcceptInvite token={token} />
          ) : (
            <>
              <p className="text-ink-muted mb-4 text-[13px]">{t("signInFirst")}</p>
              <Button asChild size="lg" className="w-full">
                <Link href={`/sign-in?next=${encodeURIComponent(`/invite/${token}`)}`}>
                  {t("signIn")}
                </Link>
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
