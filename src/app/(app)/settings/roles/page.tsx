import { RolesMatrix } from "@/components/settings/roles";
import { load } from "@/server/ops/page";
import { isRoleEditable, PERMISSION_GROUPS, ROLES } from "@/server/policy";
import { getRoleMatrix } from "@/server/queries/firm";

export const metadata = { title: "Roles" };

export default async function RolesPage() {
  const { matrix } = await load(() => getRoleMatrix.run({}));
  return (
    <RolesMatrix
      roles={ROLES.filter(isRoleEditable)}
      groups={PERMISSION_GROUPS.map((g) => ({ key: g.key, permissions: [...g.permissions] }))}
      matrix={matrix}
    />
  );
}
