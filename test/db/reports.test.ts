/**
 * M8: custom fields (definitions, validation, scope, sensitive-text refusal), reports and the
 * dashboard (in-scope numbers only), saved reports, and CSV exports (watermark, masking, audit,
 * formula guard, rate limit).
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/leads/export/route";
import "@/app/api/reports/export/route";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { csvCell, toCsv } from "@/server/domain/exports";
import { periodBounds } from "@/server/domain/reports";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "reports-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const row = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows[0] as Record<string, unknown>);
const rows = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);

type Report = {
  rows: { key: string; label: string | null; value: number; amountPaise: bigint }[];
  total: number;
};

let t: TenantWorld;
let owner: TenantContext;
let agentOwn: TenantContext;
let mine: string;
let theirs: string;

beforeAll(async () => {
  t = await buildTenant("Reports");
  owner = t.ownerCtx;
  const agent = (await loadTenantContext(
    t.tenantId,
    {
      userId: t.agentUserId,
      userName: "Report Agent",
      email: "agent@example.com",
      sessionId: null,
    },
    meta,
  ))!;
  // An agent with own scope only (the fixture agent also holds lead.read.all for isolation probes).
  agentOwn = {
    ...agent,
    permissions: new Set(
      [...agent.permissions, "report.read"].filter(
        (p) => p !== "lead.read.all" && p !== "lead.read.team",
      ),
    ) as TenantContext["permissions"],
  };
  const newLead = (name: string, phone: string, ownerId: string, source = "walk_in") => ({
    contact: { name, phone },
    lead: { ownerId, source },
    consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
  });
  mine = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("=Agent Lead", "98251 70001", t.agentUserId, "portal"),
    )
  ).leadId;
  theirs = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Owner Lead", "98251 70002", t.ownerUserId, "website"),
    )
  ).leadId;
});

describe("custom field definitions", () => {
  it("creates fields with keys from labels, refuses duplicates in spirit and keeps the type fixed", async () => {
    const r = await call<{ id: string; key: string }>("customFields.save", owner, {
      entity: "lead",
      label: "Home loan needed",
      type: "boolean",
    });
    expect(r.key).toBe("home_loan_needed");
    const floor = await call<{ id: string; key: string }>("customFields.save", owner, {
      entity: "lead",
      label: "Preferred floor",
      type: "select",
      options: ["Low", "Middle", "High"],
    });
    expect(floor.key).toBe("preferred_floor");
    // A second field with the same label gets a fresh key, never the old one.
    const again = await call<{ key: string }>("customFields.save", owner, {
      entity: "lead",
      label: "Preferred floor",
      type: "text",
    });
    expect(again.key).not.toBe("preferred_floor");
    await call("customFields.archive", owner, {
      id: (
        await row("SELECT id FROM custom_field_defs WHERE tenant_id=$1 AND key=$2", [
          t.tenantId,
          again.key,
        ])
      ).id,
      archived: true,
    });
    // Type is immutable.
    expect(
      await err(
        call("customFields.save", owner, {
          id: floor.id,
          entity: "lead",
          label: "Floor",
          type: "text",
        }),
      ),
    ).toBe("validation");
    // A pick-list needs two options.
    expect(
      await err(
        call("customFields.save", owner, {
          entity: "lead",
          label: "Tier",
          type: "select",
          options: ["A"],
        }),
      ),
    ).toBe("validation");
    // Aadhaar-shaped labels are refused.
    expect(
      await err(
        call("customFields.save", owner, {
          entity: "lead",
          label: "Ref 2345 6789 0123",
          type: "text",
        }),
      ),
    ).toBe("validation");
    expect(
      Number(
        (
          await row(
            "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='custom_field.create'",
            [t.tenantId],
          )
        ).n,
      ),
    ).toBeGreaterThanOrEqual(3);
  });

  it("only settings managers change definitions", async () => {
    expect(
      await err(
        call("customFields.save", agentOwn, { entity: "lead", label: "Agent field", type: "text" }),
      ),
    ).toBe("forbidden");
  });
});

describe("custom values", () => {
  it("validates values, refuses phones, emails, PAN and Aadhaar in text, and audits keys only", async () => {
    await call("customFields.save", owner, {
      entity: "lead",
      label: "Notes for site",
      type: "text",
    });
    await call("customFields.saveValues", owner, {
      entity: "lead",
      id: mine,
      values: {
        home_loan_needed: true,
        preferred_floor: "High",
        notes_for_site: "Prefers east facing",
      },
    });
    const stored = await row("SELECT custom FROM leads WHERE id=$1", [mine]);
    expect(stored.custom).toMatchObject({ home_loan_needed: true, preferred_floor: "High" });

    for (const bad of ["call 98251 99999", "x@y.com", "ABCDE1234F", "2345 6789 0123"])
      expect(
        await err(
          call("customFields.saveValues", owner, {
            entity: "lead",
            id: mine,
            values: { notes_for_site: bad },
          }),
        ),
      ).toBe("validation");
    expect(
      await err(
        call("customFields.saveValues", owner, {
          entity: "lead",
          id: mine,
          values: { preferred_floor: "Roof" },
        }),
      ),
    ).toBe("validation");

    const a = await row(
      "SELECT after FROM audit_events WHERE tenant_id=$1 AND action='custom_values.update' ORDER BY at DESC, id DESC LIMIT 1",
      [t.tenantId],
    );
    expect(JSON.stringify(a.after)).not.toContain("east facing");
    expect(a.after).toMatchObject({ fields: expect.arrayContaining(["notes_for_site"]) });
  });

  it("an agent can't read or write custom values on a lead outside their scope", async () => {
    expect(
      await err(call("customFields.forRecord", agentOwn, { entity: "lead", id: theirs })),
    ).toBe("not_found");
    expect(
      await err(
        call("customFields.saveValues", agentOwn, {
          entity: "lead",
          id: theirs,
          values: { home_loan_needed: true },
        }),
      ),
    ).toBe("not_found");
    const own = await call<{ values: Record<string, unknown>; canEdit: boolean }>(
      "customFields.forRecord",
      agentOwn,
      {
        entity: "lead",
        id: mine,
      },
    );
    expect(own.values.preferred_floor).toBe("High");
  });
});

describe("reports", () => {
  it("counts only leads in the user's scope", async () => {
    const all = await call<Report>("reports.run", owner, { entity: "leads", groupBy: "source" });
    const own = await call<Report>("reports.run", agentOwn, { entity: "leads", groupBy: "source" });
    expect(all.total).toBeGreaterThan(own.total);
    expect(own.rows.find((r) => r.key === "website")).toBeUndefined();
    expect(own.rows.find((r) => r.key === "portal")?.value).toBe(1);
  });

  it("groups by a pick-list custom field and refuses free-text fields", async () => {
    const r = await call<Report>("reports.run", owner, {
      entity: "leads",
      groupBy: "custom:preferred_floor",
    });
    expect(r.rows.find((x) => x.key === "High")?.value).toBe(1);
    expect(
      await err(call("reports.run", owner, { entity: "leads", groupBy: "custom:notes_for_site" })),
    ).toBe("validation");
    expect(await err(call("reports.run", owner, { entity: "visits", groupBy: "source" }))).toBe(
      "validation",
    );
  });

  it("the dashboard returns KPIs and a 12-month trend; team only for managers", async () => {
    const d = await call<{ kpi: { leads: number | null }; trend: unknown[]; team: unknown[] }>(
      "reports.dashboard",
      owner,
      { period: "fy" },
    );
    expect(d.kpi.leads).toBeGreaterThanOrEqual(2);
    expect(d.trend).toHaveLength(12);
    const a = await call<{ team: unknown[] }>("reports.dashboard", agentOwn, { period: "fy" });
    expect(a.team).toHaveLength(0);
  });

  it("Indian quarters follow the financial year", () => {
    expect(periodBounds("quarter", new Date("2026-05-10T06:00:00Z")).from).toBe("2026-04-01");
    expect(periodBounds("quarter", new Date("2026-12-19T06:00:00Z")).from).toBe("2026-10-01");
    expect(periodBounds("quarter", new Date("2027-02-01T06:00:00Z")).from).toBe("2027-01-01");
    expect(periodBounds("fy", new Date("2027-02-01T06:00:00Z")).from).toBe("2026-04-01");
  });

  it("saves personal reports; only admins share or delete shared ones", async () => {
    const spec = { entity: "leads", groupBy: "stage" };
    const { id } = await call<{ id: string }>("reports.save", agentOwn, {
      name: "My stages",
      spec,
    });
    expect(await err(call("reports.save", agentOwn, { name: "For all", spec, shared: true }))).toBe(
      "forbidden",
    );
    const shared = await call<{ id: string }>("reports.save", owner, {
      name: "Firm stages",
      spec,
      shared: true,
    });
    const opts = await call<{ saved: { id: string }[] }>("reports.options", agentOwn, {});
    expect(opts.saved.map((s) => s.id)).toEqual(expect.arrayContaining([id, shared.id]));
    const ownerOpts = await call<{ saved: { id: string }[] }>("reports.options", owner, {});
    expect(ownerOpts.saved.map((s) => s.id)).not.toContain(id);
    expect(await err(call("reports.delete", agentOwn, { id: shared.id }))).toBe("forbidden");
    expect(await err(call("reports.delete", owner, { id }))).toBe("not_found");
    await call("reports.delete", agentOwn, { id });
    expect(
      Number(
        (
          await row(
            "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action IN ('report.create','report.delete')",
            [t.tenantId],
          )
        ).n,
      ),
    ).toBe(3);
  });
});

describe("exports", () => {
  it("guards spreadsheet formulas", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("+91")).toBe("'+91");
    expect(toCsv(["a"]).charCodeAt(0)).toBe(0xfeff);
  });

  it("lead CSV is watermarked, masks phones without reveal, has custom columns, and is audited", async () => {
    const masked = {
      ...agentOwn,
      permissions: new Set(
        [...agentOwn.permissions, "export.run", "lead.export"].filter(
          (p) => p !== "contact.phone.reveal",
        ),
      ),
    } as TenantContext;
    const csv = await call<string>("leads.export", masked, { view: "all" });
    // (Response.text() drops the byte-order mark; toCsv adds it, see the unit check below.)
    expect(csv).toContain("Exported by Report Agent (agent@example.com)");
    expect(csv).toContain("IST");
    expect(csv).toContain("'=Agent Lead");
    expect(csv).not.toContain("Owner Lead");
    expect(csv).toContain("Preferred floor");
    expect(csv).not.toContain("9825170001");
    expect(csv).toMatch(/98XXXXXX01/);
    const a = await row(
      "SELECT entity_type, after FROM audit_events WHERE tenant_id=$1 AND action='export.run' ORDER BY at DESC, id DESC LIMIT 1",
      [t.tenantId],
    );
    expect(a.entity_type).toBe("lead");
    expect(a.after).toMatchObject({ entity: "leads", truncated: false });
    const total = Number(
      (
        await row(
          "SELECT count(*)::int AS n FROM leads WHERE tenant_id=$1 AND deleted_at IS NULL",
          [t.tenantId],
        )
      ).n,
    );
    const own = Number(
      (
        await row(
          "SELECT count(*)::int AS n FROM leads WHERE tenant_id=$1 AND deleted_at IS NULL AND owner_id=$2",
          [t.tenantId, t.agentUserId],
        )
      ).n,
    );
    expect((a.after as { rows: number }).rows).toBe(own);
    expect(own).toBeLessThan(total);
  });

  it("needs export.run and lead.export", async () => {
    const noExport = {
      ...owner,
      permissions: new Set([...owner.permissions].filter((p) => p !== "lead.export")),
    } as TenantContext;
    expect(await err(call("leads.export", noExport, { view: "all" }))).toBe("forbidden");
    const noRun = {
      ...owner,
      permissions: new Set([...owner.permissions].filter((p) => p !== "export.run")),
    } as TenantContext;
    expect(await err(call("reports.export", noRun, { entity: "leads", groupBy: "stage" }))).toBe(
      "forbidden",
    );
  });

  it("report CSV has totals and watermark, and exports are rate-limited", async () => {
    const csv = await call<string>("reports.export", owner, { entity: "leads", groupBy: "source" });
    expect(csv).toContain("Leads report");
    expect(csv).toContain("Total");
    expect(csv).toContain("Confidential");
    let limited: string | null = null;
    for (let i = 0; i < 12 && !limited; i++)
      limited = await err(call("leads.export", owner, { view: "open" }));
    expect(limited).toBe("rate_limited");
    const audited = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='export.run'",
      [t.tenantId],
    );
    expect(audited.length).toBeGreaterThanOrEqual(10);
  });
});
