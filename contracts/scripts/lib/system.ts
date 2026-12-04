import { ethers } from "hardhat";

/** Every number that shapes the system, in one place. */
export interface SystemParams {
  /** Dollar price of one PLMB, 6 decimals. */
  tokenPrice: bigint;
  /** Safety multiple in basis points: cap = costToCorrupt / (safetyBps / 10000). */
  safetyBps: bigint;
  /** Fee curve, 1e18 = 100% a year. */
  baseRate: bigint;
  slope1: bigint;
  slope2: bigint;
  kink: bigint;
  /** Seconds. */
  commitDuration: number;
  revealDuration: number;
  unstakeCooldown: number;
  liveness: number;
  /** Smallest bond, 6 decimals. */
  minBond: bigint;
}

const pct = (n: number) => ethers.parseEther(String(n / 100));

/** Short clocks, so a full dispute fits in a class demo. */
export const DEMO_PARAMS: SystemParams = {
  tokenPrice: 405_000n, // $0.405, UMA's price on 13 October 2026
  safetyBps: 15_000n,
  baseRate: pct(1),
  slope1: pct(9),
  slope2: pct(40),
  kink: pct(80),
  commitDuration: 120,
  revealDuration: 120,
  unstakeCooldown: 300,
  liveness: 120,
  minBond: 100_000_000n, // $100
};

/** The clocks UMA and Polymarket use: 2 hours to dispute, 24 hours each to commit and reveal, 7 days to leave. */
export const REALISTIC_PARAMS: SystemParams = {
  ...DEMO_PARAMS,
  commitDuration: 24 * 3600,
  revealDuration: 24 * 3600,
  unstakeCooldown: 7 * 24 * 3600,
  liveness: 2 * 3600,
  minBond: 750_000_000n, // $750
};

export async function deploySystem(params: SystemParams, treasury: string) {
  const usd = await (await ethers.getContractFactory("TestUSD")).deploy();
  const token = await (await ethers.getContractFactory("PlumbToken")).deploy();
  const feed = await (await ethers.getContractFactory("TokenPriceFeed")).deploy(params.tokenPrice);
  await Promise.all([usd.waitForDeployment(), token.waitForDeployment(), feed.waitForDeployment()]);

  const court = await (await ethers.getContractFactory("Court")).deploy(
    await token.getAddress(),
    await usd.getAddress(),
    treasury,
    params.commitDuration,
    params.revealDuration,
    params.unstakeCooldown,
  );
  await court.waitForDeployment();

  const model = await (await ethers.getContractFactory("SecurityModel")).deploy(
    await court.getAddress(),
    await feed.getAddress(),
    params.safetyBps,
    params.baseRate,
    params.slope1,
    params.slope2,
    params.kink,
  );
  await model.waitForDeployment();

  const oracle = await (await ethers.getContractFactory("Oracle")).deploy(
    await usd.getAddress(),
    await court.getAddress(),
    params.minBond,
    params.liveness,
  );
  await oracle.waitForDeployment();
  await (await court.setOracle(await oracle.getAddress())).wait();

  const markets = await (await ethers.getContractFactory("Markets")).deploy(
    await usd.getAddress(),
    await oracle.getAddress(),
    await court.getAddress(),
    await model.getAddress(),
  );
  await markets.waitForDeployment();

  return { usd, token, feed, court, model, oracle, markets };
}

export type System = Awaited<ReturnType<typeof deploySystem>>;

/** The commitment Court.commitVote expects. */
export function voteCommitment(vote: number, salt: string, voter: string, disputeId: bigint | number, round: number) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "bytes32", "address", "uint256", "uint8"],
      [vote, salt, voter, disputeId, round],
    ),
  );
}
