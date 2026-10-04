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
