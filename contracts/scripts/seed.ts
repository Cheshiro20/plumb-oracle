import { ethers, network } from "hardhat";
import { readDeployment } from "./lib/export";

/**
 * Fill a fresh local deployment with a starting state worth looking at.
 *
 * Stake is set to UMA's on 13 October 2026: 19.4M tokens at $0.405. That makes the cost to
 * corrupt about $5.1M and the cap about $3.4M per market, so the dashboard opens on the same
 * numbers the paper analyzes.
 *
 * Local accounts, in Hardhat's order:
 *   0 deployer   1 treasury   2 Alice   3 Bob   4 Carol   (stakers)
 *   5 Dave   6 Erin   (bettors)   7 proposer   8 disputer   9 whale
 */
const usd = (n: number) => ethers.parseUnits(String(n), 6);
const plmb = (n: number) => ethers.parseEther(String(n));
const MINUTE = 60;
const DAY = 24 * 3600;

async function main() {
  if (network.name !== "localhost" && network.name !== "hardhat") {
    throw new Error("seed.ts is for a local chain. It uses the local test accounts.");
  }
  const { chainId } = await ethers.provider.getNetwork();
  const d = readDeployment(Number(chainId));
  const signers = await ethers.getSigners();
  const [deployer, , alice, bob, carol, dave, erin, proposer, disputer, whale] = signers;

  const token = await ethers.getContractAt("PlumbToken", d.addresses.token);
  const tusd = await ethers.getContractAt("TestUSD", d.addresses.usd);
  const court = await ethers.getContractAt("Court", d.addresses.court);
  const markets = await ethers.getContractAt("Markets", d.addresses.markets);

  // Test dollars and approvals for everyone who will act in the demo.
  for (const s of [alice, bob, carol, dave, erin, proposer, disputer, whale]) {
    for (let i = 0; i < 4; i++) await (await tusd.mint(s.address, usd(1_000_000))).wait();
    for (const spender of [d.addresses.markets, d.addresses.oracle, d.addresses.court]) {
      await (await tusd.connect(s).approve(spender, ethers.MaxUint256)).wait();
    }
    await (await token.connect(s).approve(d.addresses.court, ethers.MaxUint256)).wait();
  }

  // Stake: 19.4M in total.
  for (const [s, n] of [[alice, 8_000_000], [bob, 6_400_000], [carol, 5_000_000]] as const) {
    await (await token.connect(deployer).transfer(s.address, plmb(n))).wait();
    await (await court.connect(s).stake(plmb(n))).wait();
  }
  // The whale holds tokens but has not staked: enough to take 65% if it chose to.
  await (await token.connect(deployer).transfer(whale.address, plmb(40_000_000))).wait();

  const now = (await ethers.provider.getBlock("latest"))!.timestamp;
  const seed: { question: string; closeIn: number; yes: number; no: number }[] = [
    { question: "Will the agreement be signed before the deadline?", closeIn: 3 * DAY, yes: 700_000, no: 2_500_000 },
    { question: "Will the central bank cut rates at its next meeting?", closeIn: 14 * DAY, yes: 900_000, no: 500_000 },
    { question: "Will the candidate withdraw before the filing deadline?", closeIn: 30 * DAY, yes: 60_000, no: 160_000 },
    { question: "Will the Lakers win tonight's game?", closeIn: 10 * MINUTE, yes: 24_000, no: 16_000 },
  ];
  for (const m of seed) {
    await (await markets.createMarket(m.question, now + m.closeIn)).wait();
    const id = (await markets.marketCount()) - 1n;
    await (await markets.connect(dave).bet(id, true, usd(m.yes))).wait();
    await (await markets.connect(erin).bet(id, false, usd(m.no))).wait();
  }

  console.log(`Seeded ${seed.length} markets and 19.4M PLMB of stake on chain ${chainId}.`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
