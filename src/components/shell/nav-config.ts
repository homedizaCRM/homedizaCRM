import {
  BarChart3,
  Building2,
  CalendarCheck2,
  Handshake,
  MapPinned,
  Settings,
  Trophy,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavKey =
  "today" | "leads" | "inventory" | "visits" | "bookings" | "team" | "reports" | "settings";

export const NAV: { key: NavKey; href: string; icon: LucideIcon }[] = [
  { key: "today", href: "/today", icon: CalendarCheck2 },
  { key: "leads", href: "/leads", icon: Users },
  { key: "inventory", href: "/inventory", icon: Building2 },
  { key: "visits", href: "/visits", icon: MapPinned },
  { key: "bookings", href: "/bookings", icon: Handshake },
  { key: "team", href: "/team", icon: Trophy },
  { key: "reports", href: "/reports", icon: BarChart3 },
  { key: "settings", href: "/settings", icon: Settings },
];

/** Bottom bar on mobile: Today, Leads, Inventory, Visits, More. */
export const MOBILE_NAV: NavKey[] = ["today", "leads", "inventory", "visits"];
