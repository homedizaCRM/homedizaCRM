import { MembersPanel } from "@/components/settings/members";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { ASSIGNABLE_ROLES, can } from "@/server/policy";
import { listInvites, listMembers, listTeams } from "@/server/queries/firm";

export const metadata = { title: "Members" };

export default async function MembersPage() {
  const ctx = await load(() => getTenantContext());
  const members = await load(() => listMembers.run({}));
  const invites = can(ctx, "user.invite") ? await load(() => listInvites.run({})) : [];
  const teams = await load(() => listTeams.run({}));
  return (
    <MembersPanel
      members={members}
      invites={invites}
      teams={teams.map((t) => ({ id: t.id, name: t.name }))}
      assignable={[...ASSIGNABLE_ROLES[ctx.role]]}
      canInvite={can(ctx, "user.invite")}
      canManage={can(ctx, "user.manage")}
    />
  );
}
