/**
 * lib/format.ts
 *
 * Centralised formatting helpers for the QuantAgent frontend.
 * Import from here instead of repeating these functions in page components.
 */

// -----------------------------------------------------------------------
// Numbers
// -----------------------------------------------------------------------

/** Format a large monetary value (e.g. market cap) into Chinese units. */
export function formatCap(value: number): string {
    if (!value || value <= 0) return "–";
    if (value >= 1e12) return `${(value / 1e12).toFixed(2)}万亿`;
    if (value >= 1e8) return `${(value / 1e8).toFixed(1)}亿`;
    return `${(value / 1e4).toFixed(0)}万`;
}

/** Format a yuan amount with appropriate Chinese unit suffix. */
export function formatMoney(value: number): string {
    return value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Format a trading volume figure into a human-readable string. */
export function formatVolume(v: number): string {
    if (v >= 1e8) return `${(v / 1e8).toFixed(2)}亿`;
    if (v >= 1e4) return `${(v / 1e4).toFixed(2)}万`;
    return v.toFixed(0);
}

/** Format a turnover value similarly to formatVolume. */
export function formatTurnover(value: number): string {
    if (!value || value <= 0) return "–";
    if (value >= 1e12) return `${(value / 1e12).toFixed(2)}万亿`;
    if (value >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
    return `${(value / 1e4).toFixed(0)}万`;
}

// -----------------------------------------------------------------------
// Percentage changes
// -----------------------------------------------------------------------

/** Returns "+" prefixed change percentage string, e.g. "+3.21%" or "-1.50%". */
export function formatChangePct(v: number): string {
    if (v === null || v === undefined) return "–";
    return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

/** CSS class that colours positive values green and negative values red. */
export function changeClass(v: number): string {
    return v > 0 ? "change-up" : v < 0 ? "change-down" : "";
}

// -----------------------------------------------------------------------
// Dates & times
// -----------------------------------------------------------------------

/** Format a Unix timestamp (seconds) to a localised date-time string. */
export function formatDateTime(ts: number): string {
    return new Date(ts * 1000).toLocaleString("zh-CN", { hour12: false });
}

/** Format a Unix timestamp (seconds) to a date-only string (YYYY/MM/DD). */
export function formatDate(ts: number): string {
    return new Date(ts * 1000).toLocaleDateString("zh-CN");
}
