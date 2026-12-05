import { createWalletClient, http, isAddress, nonceManager, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { publicClient } from "@/chain/clients";
import { chain, isLocal, rpcUrl } from "@/chain/config";
import { GRANT_BELOW_GAS, topUpAmount } from "@/chain/gas";

/**
 * Sends a demo wallet a little test ETH so it can pay gas.
 *
 * The sending key is FAUCET_PRIVATE_KEY, a wallet that holds nothing but test ETH. It is not the
 * deploy wallet and has no role in the contracts. The limits below are kept in memory, so they
 * are a courtesy and not a guarantee: the real ceiling is what the wallet holds.
 */

const HOUR = 60 * 60 * 1000;
const PER_CALLER = 4;
const OVERALL = 60;
const granted: { at: number; caller: string }[] = [];

function withinLimits(caller: string): boolean {
  const cutoff = Date.now() - HOUR;
  while (granted.length > 0 && granted[0].at < cutoff) granted.shift();
  return granted.length < OVERALL && granted.filter((g) => g.caller === caller).length < PER_CALLER;
}

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request) {
  if (isLocal) return refuse(400, "The local chain's accounts already have gas.");

  const key = process.env.FAUCET_PRIVATE_KEY;
  if (!key) return refuse(503, "This deployment has no gas wallet, so demo wallets cannot be used. Connect your own wallet.");

  const body = (await request.json().catch(() => null)) as { address?: unknown } | null;
  const address = body?.address;
  if (typeof address !== "string" || !isAddress(address)) return refuse(400, "Send the address of the wallet to top up.");

  try {
    const [balance, gasPrice] = await Promise.all([publicClient.getBalance({ address }), publicClient.getGasPrice()]);
    if (balance >= gasPrice * GRANT_BELOW_GAS) return Response.json({ funded: false });

    const caller = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!withinLimits(caller)) {
      return refuse(429, "The demo has handed out its test ETH for this hour. Try again later, or connect your own wallet.");
    }

    const account = privateKeyToAccount(key as Hex, { nonceManager });
    const value = topUpAmount(gasPrice);
    const reserve = await publicClient.getBalance({ address: account.address });
    if (reserve < value + gasPrice * 100_000n) {
      return refuse(503, "The demo's gas wallet is empty. Connect your own wallet, or try again once it has been refilled.");
    }

    const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
    const hash = await wallet.sendTransaction({ to: address, value });
    granted.push({ at: Date.now(), caller });
    return Response.json({ funded: true, hash });
  } catch {
    return refuse(502, "The test network did not accept the gas top-up. Try again in a few seconds.");
  }
}
