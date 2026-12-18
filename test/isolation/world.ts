import { buildTenant, type TenantWorld } from "./fixtures";

let world: Promise<{ a: TenantWorld; b: TenantWorld }> | undefined;

/** Two fully populated tenants, built once per test file. */
export function getWorld() {
  world ??= (async () => ({ a: await buildTenant("Alpha"), b: await buildTenant("Bravo") }))();
  return world;
}
