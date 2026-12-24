import { PERMISSIONS, type Permission, type Role } from "./permissions";

/**
 * Default role matrix. Tenants can change it per role (role_grants) except for the owner, and can
 * grant extra permissions to one user (user_grants).
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS,
  sales_manager: [
    "app.access",
    "settings.read",
    "user.read",
    "export.run",
    "lead.read",
    "lead.read.team",
    "lead.create",
    "lead.update",
    "lead.reassign",
    "lead.merge",
    "lead.import",
    "lead.export",
    "contact.phone.reveal",
    "task.manage",
    "visit.read",
    "visit.manage",
    "inventory.read",
    "inventory.hold",
    "owner.read",
    "owner.manage",
    // M15: managers follow mandate targets; changing terms stays with owner and admin.
    "mandate.read",
    "booking.read",
    "booking.manage",
    "report.read",
    // M23: managers set their team's monthly targets.
    "target.read",
    "target.manage",
    // M24: managers send campaigns to their team's leads.
    "campaign.manage",
    // M25: managers, agents and accounts run home loan files on bookings they can see.
    "loan.manage",
    // M43: managers and agents take pre-launch EOIs on their leads.
    "eoi.manage",
  ],
  sales_agent: [
    "app.access",
    "lead.read",
    "lead.read.team",
    "lead.create",
    "lead.update",
    "contact.phone.reveal",
    "task.manage",
    "visit.read",
    "visit.manage",
    "inventory.read",
    "inventory.hold",
    "owner.read",
    "owner.manage",
    "booking.read",
    "target.read",
    "loan.manage",
    "eoi.manage",
  ],
  // Telecallers work their own queue and call through the bridge; numbers stay masked.
  telecaller: [
    "app.access",
    "lead.read",
    "lead.create",
    "lead.update",
    "task.manage",
    "visit.read",
    "visit.manage",
    "inventory.read",
    "owner.read",
    "target.read",
  ],
  accounts: [
    "app.access",
    "settings.read",
    "export.run",
    "billing.manage",
    "inventory.read",
    // M12: accounts bills lease brokerage, so it sees owners and leases (not manage).
    "owner.read",
    // M15: accounts checks brokerage against mandate slabs.
    "mandate.read",
    "booking.read",
    "booking.manage",
    "invoice.read",
    "invoice.manage",
    // M19: accounts pays channel partners.
    "channel.payout",
    // M38: accounts pays referral rewards.
    "referral.payout",
    "report.read",
    // M23: accounts approves and pays incentives.
    "target.read",
    "incentive.manage",
    // M24: accounts records what the firm spends on ads.
    "adspend.manage",
    // M47: accounts keeps the firm's expenses and sees its profit.
    "finance.read",
    "expense.manage",
    "loan.manage",
  ],
  // External partner: registers buyers, sees only what they registered, reads inventory.
  channel_partner: ["app.access", "channel.lead.register", "lead.read", "inventory.read"],
};

/** Who hears about the firm's HomedizaCRM plan (trial ending, payment due). */
export const BILLING_CONTACT_ROLES: readonly Role[] = ["owner", "accounts"];

/** Roles that do not count as paid seats: channel partners use the CRM for free. */
export const FREE_SEAT_ROLES: readonly Role[] = ["channel_partner"];

/** Roles that must use TOTP 2FA before they can reach the app. */
export const MFA_REQUIRED_ROLES: readonly Role[] = ["owner", "admin"];

/** Roles that a given role may assign when inviting or editing members. */
export const ASSIGNABLE_ROLES: Record<Role, readonly Role[]> = {
  owner: [
    "owner",
    "admin",
    "sales_manager",
    "sales_agent",
    "telecaller",
    "accounts",
    "channel_partner",
  ],
  admin: ["admin", "sales_manager", "sales_agent", "telecaller", "accounts", "channel_partner"],
  sales_manager: [],
  sales_agent: [],
  telecaller: [],
  accounts: [],
  channel_partner: [],
};
