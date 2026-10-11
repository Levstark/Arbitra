export const VAULT_FOLDERS = ["00 - Dashboard", "01 - Products", "02 - Product Research", "03 - Sellers", "04 - Suppliers", "05 - Competitors", "06 - Watchlist", "07 - Winning Products", "08 - Avoided Products", "09 - Market & Seasonal Research", "10 - Strategies", "11 - Experiments", "12 - Lessons & Journal", "Templates"] as const;
export const NOTE_KINDS = { product: "01 - Products", product_research: "02 - Product Research", seller: "03 - Sellers", supplier: "04 - Suppliers", competitors: "05 - Competitors", market_research: "09 - Market & Seasonal Research" } as const;
export type NoteKind = keyof typeof NOTE_KINDS;
export interface VaultStatus { status: "CONNECTED" | "OFFLINE" | "NOT CONFIGURED"; vaultName: string; lastSuccessAt: string | null; message: string }
export interface VaultNote { path: string; uri: string; content: string; label: "USER KNOWLEDGE" }
export interface UserKnowledge { status: VaultStatus["status"]; label: "USER KNOWLEDGE"; notes: VaultNote[]; message: string }
