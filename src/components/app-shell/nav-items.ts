import {
  Activity,
  AlarmClock,
  BarChart3,
  Bookmark,
  CalendarDays,
  Compass,
  History,
  Image,
  Inbox,
  LayoutDashboard,
  PenLine,
  Radar,
  ScanSearch,
  Settings,
  Shuffle,
  Stethoscope,
  Store,
  Users,
} from "lucide-react";

export const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/analyse", label: "Analyse Product", icon: ScanSearch },
  { href: "/pulse", label: "Market Pulse", icon: Activity },
  { href: "/data", label: "Data Inbox", icon: Inbox },
  { href: "/scanner", label: "Scanner", icon: Radar },
  { href: "/competitors", label: "Competitors", icon: Users },
  { href: "/sellers", label: "Seller Intelligence", icon: Store },
  { href: "/seasonal", label: "Seasonal Intelligence", icon: CalendarDays },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/watchlist", label: "Watchlist", icon: Bookmark },
  { href: "/alerts", label: "Alerts", icon: AlarmClock },
  { href: "/history", label: "History", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export const TOOLS = [
  { href: "/studio/listing", label: "Listing Studio", icon: PenLine },
  { href: "/studio/creative", label: "Creative Studio", icon: Image },
  { href: "/autopsy", label: "Product Autopsy", icon: Stethoscope },
  { href: "/calculator", label: "Profit Intelligence", icon: BarChart3 },
  { href: "/supplier-match", label: "Supplier Match", icon: Shuffle },
] as const;
