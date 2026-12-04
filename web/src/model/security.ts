/**
 * The security model, in TypeScript. It mirrors contracts/SecurityModel.sol line for line so
 * the app can show live figures between transactions and the calculator can run without a chain.
 *
 * Dollar amounts have 6 decimals. Rates and ratios have 18 (ONE = 100%).
 */
export const ONE = 10n ** 18n;
export const BPS = 10_000n;
export const YEAR = 365n * 24n * 3600n;
export const CONTROL_BPS = 6500n;

export interface Curve {
  baseRate: bigint;
  slope1: bigint;
  slope2: bigint;
  kink: bigint;
}

/** Dollar value of the stake: tokens (18 decimals) times price (6 decimals per token). */
export function stakedValue(stakedTokens: bigint, price: bigint): bigint {
  return (stakedTokens * price) / ONE;
}

/** Benchmark cost of buying a winning vote: 65% of the staked value. */
export function costToCorrupt(value: bigint): bigint {
  return (value * CONTROL_BPS) / BPS;
}

/** Rule 2. The most one market may hold. */
export function capacity(cost: bigint, safetyBps: bigint): bigint {
  return (cost * BPS) / safetyBps;
}

/** How much of the cap a pot uses. ONE means exactly at the cap. */
export function utilization(pot: bigint, cap: bigint): bigint {
  if (cap === 0n) return pot === 0n ? 0n : ONE * 1000n;
  return (pot * ONE) / cap;
}

/** Rule 3. The fee curve: flat-ish up to the kink, steep after it. */
export function rateAt(u: bigint, c: Curve): bigint {
  if (u >= ONE) return c.baseRate + c.slope1 + c.slope2;
  if (u <= c.kink) return c.baseRate + (c.slope1 * u) / c.kink;
  return c.baseRate + c.slope1 + (c.slope2 * (u - c.kink)) / (ONE - c.kink);
}

/** Rule 1. Fee owed by a pot over a number of seconds. */
export function fee(pot: bigint, cap: bigint, elapsed: bigint, c: Curve): bigint {
  if (elapsed <= 0n || pot === 0n) return 0n;
  const owed = (pot * rateAt(utilization(pot, cap), c) * elapsed) / (ONE * YEAR);
  return owed > pot ? pot : owed;
}

/** (cost - pot) / cost. Positive means buying the vote costs more than the market holds. */
export function safetyFactor(pot: bigint, cost: bigint): number {
  if (cost === 0n) return pot === 0n ? 0 : -Infinity;
  return Number(((cost - pot) * 10_000n) / cost) / 10_000;
}

// ---------------------------------------------------------------------------------------------
// The same model in plain numbers, for the calculator. Dollars are dollars, rates are fractions.

export interface CurveN {
  baseRate: number;
  slope1: number;
  slope2: number;
  kink: number;
}

export function rateAtN(u: number, c: CurveN): number {
  if (u >= 1) return c.baseRate + c.slope1 + c.slope2;
  if (u <= c.kink) return c.baseRate + (c.slope1 * u) / c.kink;
  return c.baseRate + c.slope1 + (c.slope2 * (u - c.kink)) / (1 - c.kink);
}

export function curveToNumbers(c: Curve): CurveN {
  const f = (x: bigint) => Number(x) / 1e18;
  return { baseRate: f(c.baseRate), slope1: f(c.slope1), slope2: f(c.slope2), kink: f(c.kink) };
}
