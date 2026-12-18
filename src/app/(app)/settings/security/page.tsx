import { SecurityPanel } from "@/components/settings/security";
import { getTenantContext, getUserContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can, requiresMfa } from "@/server/policy";
import { getMySessions } from "@/server/queries/account";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  const ctx = await load(() => getTenantContext());
  const user = await load(() => getUserContext());
  const devices = await load(() => getMySessions.run({}));
  return (
    <SecurityPanel
      name={ctx.userName}
      mfaEnrolled={user.mfaEnrolled}
      mfaRequired={requiresMfa(ctx.role)}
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
  );
}
