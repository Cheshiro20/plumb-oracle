import { ethers, network } from "hardhat";
import { DEMO_PARAMS, REALISTIC_PARAMS, deploySystem, SystemParams } from "./lib/system";
import { exportAbis, exportDeployment } from "./lib/export";

/**
 * Deploy the whole system and record where it went.
 *
 *   npx hardhat run scripts/deploy.ts --network localhost
 *   PLUMB_CLOCKS=realistic npx hardhat run scripts/deploy.ts --network baseSepolia
 *
 * PLUMB_CLOCKS=demo (default) uses two-minute windows so a dispute fits in a presentation.
 * PLUMB_CLOCKS=realistic uses the windows UMA and Polymarket use.
 * PLUMB_TREASURY sets the treasury address; it defaults to the deployer.
 */
async function main() {
  const [deployer] = await ethers.getSigners();
  const { chainId } = await ethers.provider.getNetwork();
  const params: SystemParams = process.env.PLUMB_CLOCKS === "realistic" ? REALISTIC_PARAMS : DEMO_PARAMS;
  const signers = await ethers.getSigners();
  // On a local chain the second account plays the treasury, so its balance is easy to read.
  const treasury = process.env.PLUMB_TREASURY ?? (network.name === "localhost" || network.name === "hardhat" ? signers[1].address : deployer.address);

  console.log(`Deploying to ${network.name} (chain ${chainId}) from ${deployer.address}`);
  const sys = await deploySystem(params, treasury);

  const addresses = {
    usd: await sys.usd.getAddress(),
    token: await sys.token.getAddress(),
    feed: await sys.feed.getAddress(),
    court: await sys.court.getAddress(),
    model: await sys.model.getAddress(),
    oracle: await sys.oracle.getAddress(),
    markets: await sys.markets.getAddress(),
  };
  console.table(addresses);

  await exportAbis();
  exportDeployment({
    chainId: Number(chainId),
    deployedAt: new Date().toISOString(),
    block: await ethers.provider.getBlockNumber(),
    deployer: deployer.address,
    treasury,
    addresses,
    params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) as never,
  });
  console.log("Recorded in contracts/deployments and web/src/chain/deployments.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
