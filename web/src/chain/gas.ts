import type { Address, Hash } from "viem";
import { publicClient } from "./clients";

/**
 * Gas for demo wallets.
 *
 * A demo wallet is a key made in the visitor's browser, so it starts with nothing to pay gas
 * with. The app's own /api/gas route sends it a little test ETH from a wallet kept for that
 * purpose. Amounts are counted in gas at the current price, so they stay right when the test
 * network's price moves.
 */

/** A demo wallet asks for a top-up when it could not pay for this much gas. */
export const LOW_WATER_GAS = 900_000n;
/** The route grants one below this. Higher than the ask, so the two never disagree at the edge. */
export const GRANT_BELOW_GAS = 1_800_000n;
/** What one top-up pays for: roughly a full session of bets, stakes and votes. */
const TOP_UP_GAS = 3_000_000n;
const TOP_UP_MIN = 10_000_000_000_000n; // 0.00001 ETH
const TOP_UP_MAX = 200_000_000_000_000n; // 0.0002 ETH

export function topUpAmount(gasPrice: bigint): bigint {
  const amount = gasPrice * TOP_UP_GAS;
  return amount < TOP_UP_MIN ? TOP_UP_MIN : amount > TOP_UP_MAX ? TOP_UP_MAX : amount;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function canPay(address: Address): Promise<boolean> {
  const [balance, gasPrice] = await Promise.all([publicClient.getBalance({ address }), publicClient.getGasPrice()]);
  return balance >= gasPrice * LOW_WATER_GAS;
}

async function requestTopUp(address: Address, attempt = 0): Promise<Hash | null> {
  const response = await fetch("/api/gas", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  const body = (await response.json().catch(() => ({}))) as { hash?: Hash; error?: string };
  if (response.ok) return body.hash ?? null;
  // Two visitors asking in the same second can collide on the gas wallet's nonce. Once more.
  if (response.status === 502 && attempt === 0) {
    await sleep(2_500);
    return requestTopUp(address, 1);
  }
  throw new Error(body.error ?? "The demo wallet could not get test ETH for gas.");
}

/** Make sure a demo wallet can pay for its next transaction. `onTopUp` runs if it has to wait. */
export async function ensureGas(address: Address, onTopUp?: () => void): Promise<void> {
  if (await canPay(address)) return;
  onTopUp?.();
  const hash = await requestTopUp(address);
  if (hash) await publicClient.waitForTransactionReceipt({ hash });
  // The public endpoint is several nodes. Wait until the one answering has seen the top-up.
  for (let i = 0; i < 20; i++) {
    if (await canPay(address)) return;
    await sleep(1_000);
  }
  throw new Error("The test ETH for gas has not arrived yet. Try again in a few seconds.");
}
