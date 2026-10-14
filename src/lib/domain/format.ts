import type { Currency } from "./types";

const SYMBOLS: Record<Currency, string> = { GBP: "£", USD: "$", EUR: "€", CAD: "C$", AUD: "A$" };

export function currencySymbol(currency: Currency | string): string {
  return SYMBOLS[currency as Currency] ?? "";
}

export function formatMoney(value: number | null | undefined, currency: Currency | string = "GBP"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  return `${sign}${currencySymbol(currency)}${Math.abs(value).toFixed(2)}`;
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return Number.isInteger(value) && digits === 0 ? `${value}` : value.toFixed(digits);
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A calendar day in UK style — "15 Oct 2026" — from "2026-10-15" or a full ISO timestamp (UTC). */
export function formatDay(iso: string | null | undefined): string {
  if (typeof iso !== "string") return "date unknown";
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : Date.parse(iso);
  if (!Number.isFinite(t)) return "date unknown";
  const d = new Date(t);
  return `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
