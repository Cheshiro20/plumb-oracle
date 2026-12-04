const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A 6-decimal dollar amount as a number. Fine for display; never for arithmetic. */
export const usdNumber = (v: bigint) => Number(v) / 1e6;
export const tokenNumber = (v: bigint) => Number(v) / 1e18;

/** $3.4M, $12.9K, $840. Compact above $10,000, whole dollars below it. */
export function usd(v: bigint): string {
  return usdFromNumber(usdNumber(v));
}

export function usdFromNumber(n: number): string {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 10_000) return `${sign}$${compact.format(a)}`;
  if (a >= 100) return `${sign}$${whole.format(a)}`;
  return `${sign}$${cents.format(a)}`;
}

/** The exact figure, for places where cents matter: $3,404,700.00 */
export function usdExact(v: bigint): string {
  return `$${cents.format(usdNumber(v))}`;
}

/** 19.4M, 1,000 */
export function tokens(v: bigint): string {
  const n = tokenNumber(v);
  return n >= 10_000 ? compact.format(n) : whole.format(n);
}

/** A ratio with 18 decimals as a percentage: 94%, 9.6%, 0.3% */
export function percent(v: bigint, digits?: number): string {
  return percentFromNumber(Number(v) / 1e18, digits);
}

export function percentFromNumber(n: number, digits?: number): string {
  const p = n * 100;
  const d = digits ?? (Math.abs(p) >= 100 ? 0 : Math.abs(p) >= 10 ? 1 : 2);
  return `${p.toFixed(d)}%`;
}

export function shortAddress(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/** 2d 4h, 3h 12m, 4m 05s, 12s */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(r).padStart(2, "0")}s`;
  return `${r}s`;
}

export function dateTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Parse what a person typed into a 6-decimal amount. Returns null if it is not a number. */
export function parseUsd(input: string): bigint | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{0,6})?$/.test(cleaned)) return null;
  const [w, f = ""] = cleaned.split(".");
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
}

/** Parse what a person typed into an 18-decimal token amount. */
export function parseTokens(input: string): bigint | null {
  const cleaned = input.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{0,18})?$/.test(cleaned)) return null;
  const [w, f = ""] = cleaned.split(".");
  return BigInt(w) * 10n ** 18n + BigInt(f.padEnd(18, "0"));
}
