import { TeamsPanel } from "@/components/settings/teams";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { listMembers, listTeams } from "@/server/queries/firm";

export const metadata = { title: "Teams" };

export default async function TeamsPage() {
  const ctx = await load(() => getTenantContext());
  const [teams, members] = await Promise.all([
    load(() => listTeams.run({})),
    load(() => listMembers.run({})),
  ]);
  const people = members
    .filter((m) => m.status === "active")
    .map((m) => ({ userId: m.userId, name: m.name || m.email }));
  return <TeamsPanel teams={teams} people={people} canManage={can(ctx, "team.manage")} />;
}
