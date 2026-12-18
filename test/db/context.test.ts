import { describe, expect, it } from "vitest";
import { loadTenantContext, type UserContext } from "@/server/context";
import { buildTenant } from "../isolation/fixtures";

describe("tenant context", () => {
  it("stays a tenant context when a whole UserContext is passed as request meta", async () => {
    const t = await buildTenant("Ctx");
    const user: UserContext = { ...t.ownerUserCtx, kind: "user" };
    const ctx = await loadTenantContext(t.tenantId, user, user);
    expect(ctx?.kind).toBe("tenant");
    expect(ctx?.tenantId).toBe(t.tenantId);
    expect(ctx?.role).toBe("owner");
  });
});
