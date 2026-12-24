/** Every permission in the product. Add new ones here and to the default matrix. */
export const PERMISSIONS = [
  // Every active member
  "app.access",
  // Firm and people
  "settings.read",
  "settings.manage",
  "user.read",
  "user.invite",
  "user.manage",
  "team.manage",
  "role.manage",
  "audit.read",
  "privacy.manage",
  "export.run",
  "billing.manage",
  // Leads and contacts (M2+)
  "lead.read",
  "lead.read.team",
  "lead.read.all",
  "lead.create",
  "lead.update",
  "lead.delete",
  "lead.reassign",
  "lead.merge",
  "lead.import",
  "lead.export",
  "contact.phone.reveal",
  "channel.lead.register",
  // Channel partner portal (M19)
  "channel.manage",
  "channel.payout",
  // Referral rewards (M38)
  "referral.payout",
  // Follow-ups (M4)
  "task.manage",
  "visit.read",
  "visit.manage",
  // Inventory (M5)
  "inventory.read",
  "inventory.hold",
  "inventory.manage",
  // Owners and their listings (M11)
  "owner.read",
  "owner.manage",
  // Developer mandates (M15)
  "mandate.read",
  "mandate.manage",
  // Shared live inventory (M18)
  "inventory.share",
  // Workflow builder (M16)
  "workflow.manage",
  // Bookings and brokerage (M7)
  "booking.read",
  "booking.manage",
  "invoice.read",
  "invoice.manage",
  // Pre-launch EOIs (M43)
  "eoi.manage",
  // Home loan desk (M25)
  "loan.manage",
  // Reports (M8)
  "report.read",
  // Team targets and incentives (M23)
  "target.read",
  "target.manage",
  "incentive.manage",
  // Campaigns and ad spend (M24)
  "campaign.manage",
  "adspend.manage",
  // Firm expenses and profit (M47)
  "finance.read",
  "expense.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "owner",
  "admin",
  "sales_manager",
  "sales_agent",
  "telecaller",
  "accounts",
  "channel_partner",
] as const;

export type Role = (typeof ROLES)[number];

export const isPermission = (v: string): v is Permission =>
  (PERMISSIONS as readonly string[]).includes(v);
export const isRole = (v: string): v is Role => (ROLES as readonly string[]).includes(v);

/** Grouping for the permissions screen. */
export const PERMISSION_GROUPS: { key: string; permissions: Permission[] }[] = [
  {
    key: "firm",
    permissions: [
      "app.access",
      "settings.read",
      "settings.manage",
      "workflow.manage",
      "user.read",
      "user.invite",
      "user.manage",
      "team.manage",
      "role.manage",
      "audit.read",
      "privacy.manage",
      "export.run",
      "billing.manage",
    ],
  },
  {
    key: "leads",
    permissions: [
      "lead.read",
      "lead.read.team",
      "lead.read.all",
      "lead.create",
      "lead.update",
      "lead.delete",
      "lead.reassign",
      "lead.merge",
      "lead.import",
      "lead.export",
      "contact.phone.reveal",
      "channel.lead.register",
      "channel.manage",
    ],
  },
  { key: "followups", permissions: ["task.manage", "visit.read", "visit.manage"] },
  {
    key: "inventory",
    permissions: [
      "inventory.read",
      "inventory.hold",
      "inventory.manage",
      "owner.read",
      "owner.manage",
      "mandate.read",
      "mandate.manage",
      "inventory.share",
    ],
  },
  {
    key: "bookings",
    permissions: [
      "booking.read",
      "booking.manage",
      "invoice.read",
      "invoice.manage",
      "loan.manage",
      "channel.payout",
      "referral.payout",
    ],
  },
  {
    key: "reports",
    permissions: [
      "report.read",
      "target.read",
      "target.manage",
      "incentive.manage",
      "campaign.manage",
      "adspend.manage",
    ],
  },
  {
    key: "finance",
    permissions: ["finance.read", "expense.manage"],
  },
];
