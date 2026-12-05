import type { Address, Chain } from "viem";
import { baseSepolia, hardhat, polygonAmoy } from "viem/chains";
import { deployments } from "./deployments";

/**
 * Which chain the app talks to.
 *
 * NEXT_PUBLIC_CHAIN_ID decides, when it is set at build time. Without it, a development server
 * uses the local Hardhat chain and a production build uses the public test deployment, so the
 * hosted site needs no configuration. NEXT_PUBLIC_RPC_URL optionally overrides the endpoint.
 */
const CHAINS: Record<number, Chain> = {
  [hardhat.id]: hardhat,
  [baseSepolia.id]: baseSepolia,
  [polygonAmoy.id]: polygonAmoy,
};

const DEFAULT_RPC: Record<number, string> = {
  [hardhat.id]: "http://127.0.0.1:8545",
  [baseSepolia.id]: "https://sepolia.base.org",
  [polygonAmoy.id]: "https://rpc-amoy.polygon.technology",
};

interface DeploymentRecord {
  chainId: number;
  deployedAt: string;
  block: number;
  deployer: string;
  treasury: string;
  addresses: Record<"usd" | "token" | "feed" | "court" | "model" | "oracle" | "markets", string>;
  params: Record<string, string>;
}

const publicDeployments = Object.keys(deployments)
  .map(Number)
  .filter((id) => id !== hardhat.id);
const defaultChainId =
  process.env.NODE_ENV === "production" && publicDeployments.length > 0 ? publicDeployments[0] : hardhat.id;

export const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? defaultChainId);
export const chain: Chain = CHAINS[chainId] ?? hardhat;
export const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL ?? DEFAULT_RPC[chainId] ?? DEFAULT_RPC[hardhat.id];
export const isLocal = chainId === hardhat.id;

/** What to ask of a visitor nobody is signing for yet. */
export const PICK_ACTOR = isLocal ? "Choose an account" : "Start a demo wallet";

const record = (deployments as unknown as Record<number, DeploymentRecord | undefined>)[chainId];

/** True when the contracts have been deployed to the configured chain. */
export const isDeployed = record !== undefined;

const addr = (key: keyof DeploymentRecord["addresses"]) =>
  (record?.addresses[key] ?? "0x0000000000000000000000000000000000000000") as Address;

export const addresses = {
  usd: addr("usd"),
  token: addr("token"),
  feed: addr("feed"),
  court: addr("court"),
  model: addr("model"),
  oracle: addr("oracle"),
  markets: addr("markets"),
};

const big = (key: string, fallback: bigint) => (record ? BigInt(record.params[key]) : fallback);
const num = (key: string, fallback: number) => (record ? Number(record.params[key]) : fallback);

/** The numbers the system was deployed with. They are immutable on chain. */
export const params = {
  safetyBps: big("safetyBps", 15_000n),
  baseRate: big("baseRate", 10n ** 16n),
  slope1: big("slope1", 9n * 10n ** 16n),
  slope2: big("slope2", 4n * 10n ** 17n),
  kink: big("kink", 8n * 10n ** 17n),
  commitDuration: num("commitDuration", 120),
  revealDuration: num("revealDuration", 120),
  unstakeCooldown: num("unstakeCooldown", 300),
  liveness: num("liveness", 120),
  minBond: big("minBond", 100_000_000n),
};

export const deployer = (record?.deployer ?? "0x0000000000000000000000000000000000000000") as Address;
export const treasury = (record?.treasury ?? "0x0000000000000000000000000000000000000000") as Address;

/** Constants fixed in the contracts. */
export const CONTROL_BPS = 6500n;
export const BOND_BPS = 50n;
export const SLASH_BPS = 10n;
export const PROTOCOL_FEE_BPS = 1000n;
export const MAX_ROUNDS = 3;
export const RESOLUTION_REWARD = 10_000_000n;

export const YES = 1;
export const NO = 2;
export const VOID = 3;
