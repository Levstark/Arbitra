import {
  Activity,
  AlarmClock,
  BarChart3,
  Bookmark,
  CalendarDays,
  Compass,
  Cpu,
  History,
  Image,
  Inbox,
  ListTodo,
  Truck,
  MousePointerClick,
  PenLine,
  Radar,
  ScanSearch,
  Settings,
  Shuffle,
  Sparkles,
  Stethoscope,
  Store,
  Users,
  Workflow,
  Zap,
  Crosshair,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Extra words the command palette matches on. */
  keywords?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

/** One source of truth for navigation: sidebar, mobile menu and the command palette. */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "command",
    label: "Command",
    items: [
      { href: "/dashboard", label: "Command Center", icon: Cpu, keywords: "home dashboard core overview radar" },
      { href: "/analyse", label: "Analyse Product", icon: ScanSearch, keywords: "amazon url asin check" },
      { href: "/signals", label: "Signals", icon: Zap, keywords: "intelligence stream changes events" },
    ],
  },
  {
    id: "intelligence",
    label: "Intelligence",
    items: [
      { href: "/pulse", label: "Market Pulse", icon: Activity, keywords: "market momentum emerging threats" },
      { href: "/analyst", label: "AI Analyst", icon: Sparkles, keywords: "ask question chat" },
      { href: "/agents", label: "Multi-Agent", icon: Workflow, keywords: "arbitra core agents run auditor" },
      { href: "/seasonal", label: "Seasonal Intelligence", icon: CalendarDays, keywords: "christmas calendar timing" },
      { href: "/sellers", label: "Seller Intelligence", icon: Store, keywords: "competitors sellers" },
      { href: "/competitors", label: "Competitors", icon: Users, keywords: "seller search" },
      { href: "/scanner", label: "Scanner", icon: Radar, keywords: "scan bulk" },
      { href: "/discover", label: "Opportunity Radar", icon: Compass, keywords: "discover ideas find products what should I sell winning products product hunter opportunities" },
    ],
  },
  {
    id: "studios",
    label: "Studios & tools",
    items: [
      { href: "/studio/bulk", label: "Bulk Listing Studio", icon: PenLine, keywords: "bulk drafts export csv listings" },
      { href: "/studio/listing", label: "Listing Studio", icon: PenLine, keywords: "title description psychology" },
      { href: "/studio/creative", label: "Creative Studio", icon: Image, keywords: "images photos" },
      { href: "/autopsy", label: "Product Autopsy", icon: Stethoscope, keywords: "why failed" },
      { href: "/calculator", label: "Profit Intelligence", icon: BarChart3, keywords: "margin fees calculator" },
      { href: "/sniper", label: "Product Sniper", icon: Crosshair, keywords: "supplier finder substitute source match compare" },
      { href: "/supplier-match", label: "Supplier Match", icon: Shuffle, keywords: "supplier compare api" },
    ],
  },
  {
    id: "data",
    label: "Data",
    items: [
      { href: "/data", label: "Data Inbox", icon: Inbox, keywords: "import csv seller hub research trends" },
      { href: "/companion", label: "Browser Companion", icon: MousePointerClick, keywords: "capture extension" },
    ],
  },
  {
    id: "tracking",
    label: "Tracking",
    items: [
      { href: "/orders", label: "Orders", icon: Truck, keywords: "orders fulfilment fulfillment supplier order dispatch seller hub sales" },
      { href: "/actions", label: "Action Queue", icon: ListTodo, keywords: "price action stock action update queue approve export ready publish" },
      { href: "/watchlist", label: "Watchlist", icon: Bookmark, keywords: "saved watched" },
      { href: "/alerts", label: "Alerts", icon: AlarmClock, keywords: "rules notifications" },
      { href: "/history", label: "History", icon: History, keywords: "past analyses" },
      { href: "/settings", label: "Settings", icon: Settings, keywords: "preferences fees api keys" },
    ],
  },
];

export const ALL_NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Bottom tab bar on phones: the intelligence core and the four most-used destinations. */
export const MOBILE_TABS: NavItem[] = [
  { href: "/dashboard", label: "Core", icon: Cpu },
  { href: "/pulse", label: "Market", icon: Activity },
  { href: "/analyst", label: "Analyst", icon: Sparkles },
  { href: "/agents", label: "Agents", icon: Workflow },
];

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`) || (href === "/analyse" && pathname.startsWith("/products/"));
}
