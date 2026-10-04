import {
  AlarmClock,
  BarChart3,
  Bookmark,
  Compass,
  History,
  LayoutDashboard,
  Radar,
  ScanSearch,
  Settings,
  Shuffle,
  Store,
  Users,
} from "lucide-react";

export const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/analyse", label: "Analyse Product", icon: ScanSearch },
  { href: "/scanner", label: "Scanner", icon: Radar },
  { href: "/competitors", label: "Competitors", icon: Users },
  { href: "/sellers", label: "Seller Research", icon: Store },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/watchlist", label: "Watchlist", icon: Bookmark },
  { href: "/alerts", label: "Alerts", icon: AlarmClock },
  { href: "/history", label: "History", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export const TOOLS = [
  { href: "/supplier-match", label: "Supplier Match", icon: Shuffle },
  { href: "/calculator", label: "Profit Calculator", icon: BarChart3 },
] as const;
