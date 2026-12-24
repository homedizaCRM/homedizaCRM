import {
  BarChart3,
  Building2,
  Gauge,
  CalendarCheck2,
  Handshake,
  MapPinned,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Settings,
  Trophy,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type NavKey =
  | "today"
  | "overview"
  | "leads"
  | "inbox"
  | "calls"
  | "inventory"
  | "visits"
  | "bookings"
  | "team"
  | "campaigns"
  | "finance"
  | "reports"
  | "settings";

export const NAV: { key: NavKey; href: string; icon: LucideIcon }[] = [
  { key: "today", href: "/today", icon: CalendarCheck2 },
  { key: "overview", href: "/overview", icon: Gauge },
  { key: "leads", href: "/leads", icon: Users },
  { key: "inbox", href: "/inbox", icon: MessageCircle },
  { key: "calls", href: "/calls", icon: PhoneCall },
  { key: "inventory", href: "/inventory", icon: Building2 },
  { key: "visits", href: "/visits", icon: MapPinned },
  { key: "bookings", href: "/bookings", icon: Handshake },
  { key: "team", href: "/team", icon: Trophy },
  { key: "campaigns", href: "/campaigns", icon: Megaphone },
  { key: "finance", href: "/finance", icon: Wallet },
  { key: "reports", href: "/reports", icon: BarChart3 },
  { key: "settings", href: "/settings", icon: Settings },
];

/** Bottom bar on mobile: Today, Leads, Inventory, Visits, More. */
export const MOBILE_NAV: NavKey[] = ["today", "leads", "inventory", "visits"];
