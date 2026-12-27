import {
  Boxes,
  ChartColumn,
  CircleHelp,
  FileText,
  Globe,
  LayoutDashboard,
  type LucideIcon,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { type LazyExoticComponent, lazy } from "react";
import type { Module, Permission, Session } from "@/lib/ipc/types";

function packIcon(name: keyof typeof import("./pack-icons")): LazyExoticComponent<LucideIcon> {
  return lazy(() => import("./pack-icons").then((icons) => ({ default: icons[name] })));
}

export interface NavItem {
  path: string;
  labelKey: string;
  icon: LucideIcon | LazyExoticComponent<LucideIcon>;
  anyOf: readonly Permission[];
  linkedOnly?: boolean;
  modules?: readonly Module[];
}

export const REPORT_PERMISSIONS: readonly Permission[] = [
  "reports.sales",
  "reports.stock",
  "reports.profit",
  "reports.cash",
  "reports.tax",
  "purchases.view",
  "credit.view",
];

export const DOCUMENT_PERMISSIONS: readonly Permission[] = [
  "documents.invoice",
  "documents.quote",
  "documents.delivery",
  "documents.credit_note",
];

export const ARCHIVE_PERMISSIONS: readonly Permission[] = [
  ...DOCUMENT_PERMISSIONS,
  "sales.view_all",
  "purchases.view",
  "stock.transfer",
];

export const NAV_ITEMS: readonly NavItem[] = [
  { path: "/dashboard", labelKey: "nav:dashboard", icon: LayoutDashboard, anyOf: ["reports.sales"] },
  { path: "/pos", labelKey: "nav:pos", icon: ShoppingCart, anyOf: ["sales.create"] },
  { path: "/orders", labelKey: "nav:orders", icon: Globe, anyOf: ["sales.create"], linkedOnly: true },
  {
    path: "/sales",
    labelKey: "nav:sales",
    icon: ReceiptText,
    anyOf: ["sales.view_all", "sales.reprint", "sales.return"],
  },
  { path: "/cash", labelKey: "nav:cash", icon: Wallet, anyOf: ["cash.open", "cash.view_history"] },
  { path: "/products", labelKey: "nav:products", icon: Package, anyOf: ["products.view"] },
  { path: "/stock", labelKey: "nav:stock", icon: Boxes, anyOf: ["stock.view", "stock.count"] },
  { path: "/customers", labelKey: "nav:customers", icon: Users, anyOf: ["customers.view"] },
  {
    path: "/purchases",
    labelKey: "nav:purchases",
    icon: Truck,
    anyOf: ["purchases.view", "suppliers.manage"],
  },
  { path: "/documents", labelKey: "nav:documents", icon: FileText, anyOf: ARCHIVE_PERMISSIONS },
  { path: "/reports", labelKey: "nav:reports", icon: ChartColumn, anyOf: REPORT_PERMISSIONS },
  { path: "/settings", labelKey: "nav:settings", icon: Settings, anyOf: [] },
  { path: "/help", labelKey: "nav:help", icon: CircleHelp, anyOf: [] },
];

export const LIVE_MODULES: readonly string[] = [
  "/dashboard",
  "/cash",
  "/pos",
  "/orders",
  "/sales",
  "/products",
  "/stock",
  "/customers",
  "/purchases",
  "/documents",
  "/reports",
  "/help",
];

export const MODULE_ITEMS: readonly NavItem[] = NAV_ITEMS.filter(
  (item) => item.path !== "/settings" && !LIVE_MODULES.includes(item.path),
);

export const PACK_ITEMS: readonly NavItem[] = [
  {
    path: "/restaurant",
    labelKey: "nav:restaurant",
    icon: packIcon("ChefHat"),
    anyOf: ["sales.create", "settings.company"],
    modules: ["restaurant"],
  },
  {
    path: "/services",
    labelKey: "nav:services",
    icon: packIcon("Wrench"),
    anyOf: ["sales.create"],
    modules: ["repairs"],
  },
  {
    path: "/instalments",
    labelKey: "nav:instalments",
    icon: packIcon("HandCoins"),
    anyOf: ["credit.view", "sales.create"],
    modules: ["instalments"],
  },
  {
    path: "/rounds",
    labelKey: "nav:rounds",
    icon: packIcon("Van"),
    anyOf: ["documents.delivery"],
    modules: ["delivery_rounds"],
  },
  {
    path: "/customer-orders",
    labelKey: "nav:customerOrders",
    icon: packIcon("CalendarClock"),
    anyOf: ["sales.create", "documents.quote"],
    modules: ["orders", "appointments"],
  },
  {
    path: "/loyalty",
    labelKey: "nav:loyalty",
    icon: packIcon("Heart"),
    anyOf: ["customers.view", "sales.create", "reports.cash", "settings.company"],
    modules: ["loyalty", "gift_vouchers"],
  },
  {
    path: "/jewellery",
    labelKey: "nav:jewellery",
    icon: packIcon("Gem"),
    anyOf: ["products.view", "sales.create", "customers.manage"],
    modules: ["jewellery"],
  },
  {
    path: "/staff",
    labelKey: "nav:staff",
    icon: packIcon("UserCog"),
    anyOf: ["settings.users", "reports.cash"],
    modules: ["staff"],
  },
  {
    path: "/staff-attendance",
    labelKey: "nav:staffAttendance",
    icon: UserCheck,
    anyOf: ["settings.users"],
    modules: ["staff"],
  },
  {
    path: "/zakat",
    labelKey: "nav:zakat",
    icon: packIcon("Scale"),
    anyOf: ["reports.profit"],
    modules: ["zakat"],
  },
];

export function visibleNavItems(session: Session, linked = false): NavItem[] {
  return NAV_ITEMS.filter((item) => (linked || !item.linkedOnly) && mayOpen(session, item));
}

function mayOpen(session: Session, item: NavItem): boolean {
  return item.anyOf.length === 0 || item.anyOf.some((p) => session.permissions.includes(p));
}

export function visibleItems(session: Session, modules: readonly Module[], linked = false): NavItem[] {
  const on = (item: NavItem) => !item.modules || item.modules.some((m) => modules.includes(m));
  const packs = PACK_ITEMS.filter((item) => mayOpen(session, item) && on(item));
  const base = visibleNavItems(session, linked);
  const settingsAt = base.findIndex((item) => item.path === "/settings");
  return [...base.slice(0, settingsAt), ...packs, ...base.slice(settingsAt)];
}

export function backOfficeHome(session: Session): string {
  const live = visibleNavItems(session).find(
    (item) => item.path !== "/pos" && item.path !== "/help" && LIVE_MODULES.includes(item.path),
  );
  return live?.path ?? "/settings";
}

export function landingRoute(session: Session): string {
  return session.permissions.includes("sales.create") ? "/pos" : backOfficeHome(session);
}
