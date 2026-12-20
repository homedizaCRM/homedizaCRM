/** Inventory option lists shared by the server (Zod) and the UI. Labels live in messages/en.json. */
export const PROJECT_STATUSES = ["pre_launch", "under_construction", "ready_to_move"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROPERTY_TYPES = [
  "apartment",
  "villa",
  "row_house",
  "plot",
  "penthouse",
  "office",
  "shop",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const LISTING_KINDS = ["primary", "resale"] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];

export const UNIT_STATUSES = ["available", "hold", "blocked", "booked", "sold", "rented"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/** Statuses an owner's (resale or rental) listing can be set to by hand. */
export const LISTING_STATUSES = ["available", "blocked", "rented", "sold"] as const;

/** M11 rentals. */
export const FURNISHINGS = ["unfurnished", "semi_furnished", "furnished"] as const;
export type Furnishing = (typeof FURNISHINGS)[number];

export const FACINGS = [
  "east",
  "west",
  "north",
  "south",
  "north_east",
  "north_west",
  "south_east",
  "south_west",
] as const;
export type Facing = (typeof FACINGS)[number];

export const MEDIA_KINDS = ["photo", "brochure", "floor_plan", "price_list", "other"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Common amenities offered as one-tap chips; firms can add their own text too. */
export const AMENITIES = [
  "clubhouse",
  "pool",
  "gym",
  "garden",
  "kids_play",
  "jogging_track",
  "indoor_games",
  "party_hall",
  "security",
  "cctv",
  "power_backup",
  "lift",
  "parking",
  "ev_charging",
  "solar",
  "rainwater",
  "temple",
  "senior_corner",
] as const;
export type Amenity = (typeof AMENITIES)[number];

export const HOLD_HOURS = [2, 24, 48, 72] as const;
export const MAX_UNITS_PER_FILE = 2000;
export const MAX_TOWER_FLOORS = 120;
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
export const MEDIA_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

/** M11 leases: active until renewed (a new lease follows), ended (moved out) or cancelled. */
export const LEASE_STATUSES = ["active", "renewed", "ended", "cancelled"] as const;
export type LeaseStatus = (typeof LEASE_STATUSES)[number];
/** Days before a lease ends when its agent is nudged to talk renewal. */
export const LEASE_RENEWAL_DAYS = 60;
