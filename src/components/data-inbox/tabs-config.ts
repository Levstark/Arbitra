/** Data Inbox tabs (plain module so both the server page and the client tab strip can read it). */
export const INBOX_TABS = [
  { id: "import", label: "Import Data" },
  { id: "seller-hub", label: "Seller Hub" },
  { id: "research", label: "Product Research" },
  { id: "supplier", label: "Supplier Data" },
  { id: "trends", label: "Trend Data" },
  { id: "history", label: "Import History" },
] as const;
export type InboxTab = (typeof INBOX_TABS)[number]["id"];
