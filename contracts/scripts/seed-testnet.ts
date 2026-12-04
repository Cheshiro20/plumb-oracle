import { ethers, network } from "hardhat";
import type { ContractTransactionResponse } from "ethers";
import { readDeployment } from "./lib/export";

/**
 * Give a public test deployment a starting state, using only the deployer's account.
 *
 *   npx hardhat run scripts/seed-testnet.ts --network baseSepolia
 *
 * The deployer stakes 19.4M PLMB (UMA's staked total on 13 October 2026), mints itself test
 * dollars, opens four markets and bets on both sides of each. One of the markets closes in
 * thirty minutes so a full resolution can be shown live; the deployer's stake is enough to
 * decide a dispute on its own.
 *
 * The script can be run again after a failure: it checks what is already on chain and only
 * does what is missing.
 */
const usd = (n: number) => ethers.parseUnits(String(n), 6);
const plmb = (n: number) => ethers.parseEther(String(n));
const MINUTE = 60;
const DAY = 24 * 3600;
const STAKE = 19_400_000;

// Public RPC endpoints sit behind several nodes, and one of them can answer a read with state
// from before the transaction that was just confirmed. Waiting an extra block avoids most of it.
const CONFIRMATIONS = 2;

// A bet may or may not have to pay the security fee, depending on what happened in the market
// since the gas was estimated, so give it a fixed limit with room for both paths.
const BET_GAS = 500_000n;

const SEED: { question: string; closeIn: number; yes: number; no: number }[] = [
  { question: "Will the agreement be signed before the deadline?", closeIn: 7 * DAY, yes: 700_000, no: 2_500_000 },
  { question: "Will the central bank cut rates at its next meeting?", closeIn: 14 * DAY, yes: 900_000, no: 500_000 },
  { question: "Will the candidate withdraw before the filing deadline?", closeIn: 30 * DAY, yes: 60_000, no: 160_000 },
  { question: "Will the Lakers win tonight's game?", closeIn: 30 * MINUTE, yes: 24_000, no: 16_000 },
];

async function sent(tx: Promise<ContractTransactionResponse>) {
  const receipt = await (await tx).wait(CONFIRMATIONS);
  if (!receipt || receipt.status !== 1) throw new Error("A transaction was mined but reverted.");
  return receipt;
}

async function main() {
  if (network.name === "localhost" || network.name === "hardhat") {
    throw new Error("Use scripts/seed.ts on a local chain.");
  }
  const { chainId } = await ethers.provider.getNetwork();
  const d = readDeployment(Number(chainId));
  const [deployer] = await ethers.getSigners();

  const token = await ethers.getContractAt("PlumbToken", d.addresses.token);
  const tusd = await ethers.getContractAt("TestUSD", d.addresses.usd);
  const court = await ethers.getContractAt("Court", d.addresses.court);
  const markets = await ethers.getContractAt("Markets", d.addresses.markets);
  console.log(`Seeding chain ${chainId} from ${deployer.address}`);

  // Approvals.
  for (const spender of [d.addresses.markets, d.addresses.oracle, d.addresses.court]) {
    if ((await tusd.allowance(deployer.address, spender)) === 0n) await sent(tusd.approve(spender, ethers.MaxUint256));
  }
  if ((await token.allowance(deployer.address, d.addresses.court)) === 0n) {
    await sent(token.approve(d.addresses.court, ethers.MaxUint256));
  }

  // Stake.
  if ((await court.sharesOf(deployer.address)) === 0n) {
    await sent(court.stake(plmb(STAKE)));
    console.log(`  staked ${STAKE.toLocaleString()} PLMB`);
  }

  // Markets and bets.
  const existing = Number(await markets.marketCount());
  for (let i = 0; i < SEED.length; i++) {
    const m = SEED[i];
    let id: bigint;
    if (i < existing) {
      id = BigInt(i);
    } else {
      const now = (await ethers.provider.getBlock("latest"))!.timestamp;
      const receipt = await sent(markets.createMarket(m.question, now + m.closeIn));
      // Take the id from the event, never from a read made straight after the write.
      const created = receipt.logs
        .map((log) => {
          try {
            return markets.interface.parseLog(log);
          } catch {
            return null;
          }
        })
        .find((parsed) => parsed?.name === "MarketCreated");
      if (!created) throw new Error("createMarket did not emit MarketCreated.");
      id = created.args.marketId as bigint;
    }

    const state = await markets.getMarket(id);
    for (const [yes, amount, pool] of [[true, m.yes, state.yesPool], [false, m.no, state.noPool]] as const) {
      if (pool > 0n) continue;
      if ((await tusd.balanceOf(deployer.address)) < usd(amount)) {
        for (let need = amount; need > 0; need -= 1_000_000) await sent(tusd.mint(deployer.address, usd(1_000_000)));
      }
      await sent(markets.bet(id, yes, usd(amount), { gasLimit: BET_GAS }));
    }
    console.log(`  market ${id}: ${m.question}`);
  }
  console.log("Done.");
}

main().catch((e) => {
  console.error(e.shortMessage ?? e.message ?? e);
  process.exitCode = 1;
});
