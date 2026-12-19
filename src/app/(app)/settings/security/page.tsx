import { SecurityPanel } from "@/components/settings/security";
import { mfaEnabled } from "@/server/auth/mfa-mode";
import { MyPhoneCard } from "@/components/settings/whatsapp";
import { getTenantContext, getUserContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can, requiresMfa } from "@/server/policy";
import { getMySessions } from "@/server/queries/account";
import { myCallPhone } from "@/server/queries/followups";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  const ctx = await load(() => getTenantContext());
  const [user, devices, phone] = await Promise.all([
    load(() => getUserContext()),
    load(() => getMySessions.run({})),
    load(() => myCallPhone.run({})),
  ]);
  return (
    <div className="space-y-6">
      <SecurityPanel
        name={ctx.userName}
        mfaEnrolled={user.mfaEnrolled}
        mfaRequired={mfaEnabled() && requiresMfa(ctx.role)}
        mfaAvailable={mfaEnabled()}
        idleTimeoutMinutes={ctx.idleTimeoutMinutes}
        canManageFirm={can(ctx, "settings.manage")}
        devices={devices.map((d) => ({
          id: d.id,
          ipAddress: d.ipAddress,
          userAgent: d.userAgent,
          lastActiveAt: d.lastActiveAt,
          current: d.current,
        }))}
      />
      <MyPhoneCard masked={phone.masked} />
    </div>
  );
}
