import { ethers, network } from "hardhat";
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
 */
const usd = (n: number) => ethers.parseUnits(String(n), 6);
const plmb = (n: number) => ethers.parseEther(String(n));
const MINUTE = 60;
const DAY = 24 * 3600;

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
  const wait = async (tx: Promise<{ wait: () => Promise<unknown> }>) => (await tx).wait();

  console.log(`Seeding chain ${chainId} from ${deployer.address}`);
  for (let i = 0; i < 6; i++) await wait(tusd.mint(deployer.address, usd(1_000_000)));
  for (const spender of [d.addresses.markets, d.addresses.oracle, d.addresses.court]) {
    await wait(tusd.approve(spender, ethers.MaxUint256));
  }
  await wait(token.approve(d.addresses.court, ethers.MaxUint256));
  await wait(court.stake(plmb(19_400_000)));

  const now = (await ethers.provider.getBlock("latest"))!.timestamp;
  const seed: { question: string; closeIn: number; yes: number; no: number }[] = [
    { question: "Will the agreement be signed before the deadline?", closeIn: 7 * DAY, yes: 700_000, no: 2_500_000 },
    { question: "Will the central bank cut rates at its next meeting?", closeIn: 14 * DAY, yes: 900_000, no: 500_000 },
    { question: "Will the candidate withdraw before the filing deadline?", closeIn: 30 * DAY, yes: 60_000, no: 160_000 },
    { question: "Will the Lakers win tonight's game?", closeIn: 30 * MINUTE, yes: 24_000, no: 16_000 },
  ];
  for (const m of seed) {
    await wait(markets.createMarket(m.question, now + m.closeIn));
    const id = (await markets.marketCount()) - 1n;
    await wait(markets.bet(id, true, usd(m.yes)));
    await wait(markets.bet(id, false, usd(m.no)));
    console.log(`  market ${id}: ${m.question}`);
  }
  console.log("Done.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
