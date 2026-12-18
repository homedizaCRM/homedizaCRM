/**
 * Fictional sample data for local development and E2E tests. No real people or firms.
 * The TOTP secret below is for local seed users only; the seed refuses to run in production.
 */
export const SEED_TENANT_ID = "01936f4e-0000-7000-8000-00000000a001";
export const SEED_TENANT_SLUG = "sabarmati-realty";
export const SEED_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
/** Password of every sample user in development and test. A public demo must set SEED_PASSWORD instead. */
export const SEED_DEV_PASSWORD = "sabarmati-demo-2026";

export const SEED_USERS = [
  {
    key: "owner",
    name: "Kavya Shah",
    email: "owner@sabarmati.example.com",
    role: "owner",
    mfa: true,
  },
  {
    key: "admin",
    name: "Rakesh Patel",
    email: "admin@sabarmati.example.com",
    role: "admin",
    mfa: true,
  },
  {
    key: "manager",
    name: "Nidhi Mehta",
    email: "manager@sabarmati.example.com",
    role: "sales_manager",
    mfa: false,
  },
  {
    key: "agent",
    name: "Arjun Desai",
    email: "agent@sabarmati.example.com",
    role: "sales_agent",
    mfa: false,
  },
  {
    key: "agent2",
    name: "Pooja Trivedi",
    email: "agent2@sabarmati.example.com",
    role: "sales_agent",
    mfa: false,
  },
  {
    key: "telecaller",
    name: "Imran Sheikh",
    email: "telecaller@sabarmati.example.com",
    role: "telecaller",
    mfa: false,
  },
  {
    key: "accounts",
    name: "Hetal Joshi",
    email: "accounts@sabarmati.example.com",
    role: "accounts",
    mfa: false,
  },
  {
    key: "partner",
    name: "Vikram Brokers",
    email: "partner@sabarmati.example.com",
    role: "channel_partner",
    mfa: false,
  },
] as const;

export type SeedUserKey = (typeof SEED_USERS)[number]["key"];

const cr = (n: number) => BigInt(Math.round(n * 1e9));
const lakh = (n: number) => BigInt(Math.round(n * 1e7));

export const SEED_DEVELOPERS = [
  {
    key: "riverfront",
    name: "Riverfront Developers",
    gstin: "24AAKFR4821M1Z3",
    website: "https://riverfront.example.com",
  },
  {
    key: "sanskar",
    name: "Sanskar Infra",
    gstin: "24AAJCS7315P1ZQ",
    website: "https://sanskar.example.com",
  },
  { key: "navkar", name: "Navkar Buildcon", gstin: "24AAHFN2290L1Z8", website: null },
] as const;

export const SEED_PROJECTS = [
  {
    name: "Sabarmati Skyline",
    developer: "riverfront",
    locality: "Motera",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA11842/2025",
    status: "under_construction",
    type: "apartment",
    bhk: [3, 4],
    min: cr(1.85),
    max: cr(2.72),
    possession: "2028-06-30",
    lat: 23.0937,
    lng: 72.5977,
  },
  {
    name: "Stadium View Residency",
    developer: "sanskar",
    locality: "Motera",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA10377/2024",
    status: "under_construction",
    type: "apartment",
    bhk: [2, 3],
    min: lakh(68),
    max: cr(1.1),
    possession: "2027-12-31",
    lat: 23.0899,
    lng: 72.6011,
  },
  {
    name: "Koteshwar Greens",
    developer: "navkar",
    locality: "Koteshwar",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA12503/2025",
    status: "pre_launch",
    type: "apartment",
    bhk: [3],
    min: lakh(96),
    max: cr(1.4),
    possession: "2029-03-31",
    lat: 23.1105,
    lng: 72.6052,
  },
  {
    name: "Temple Town Villas",
    developer: "riverfront",
    locality: "Koteshwar",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA09921/2024",
    status: "under_construction",
    type: "villa",
    bhk: [4],
    min: cr(2.9),
    max: cr(3.6),
    possession: "2027-09-30",
    lat: 23.1141,
    lng: 72.6093,
  },
  {
    name: "Chandkheda Central",
    developer: "sanskar",
    locality: "Chandkheda",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA08714/2023",
    status: "ready_to_move",
    type: "apartment",
    bhk: [2],
    min: lakh(48),
    max: lakh(62),
    possession: "2025-11-30",
    lat: 23.1086,
    lng: 72.585,
  },
  {
    name: "Visat Heights",
    developer: "navkar",
    locality: "Chandkheda",
    rera: "PR/GJ/AHMEDABAD/AUDA/RAA11206/2025",
    status: "under_construction",
    type: "apartment",
    bhk: [2, 3],
    min: lakh(78),
    max: cr(1.05),
    possession: "2028-01-31",
    lat: 23.1012,
    lng: 72.5794,
  },
] as const;
