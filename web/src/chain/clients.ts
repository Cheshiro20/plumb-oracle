import { createPublicClient, createTestClient, http } from "viem";
import { chain, rpcUrl } from "./config";

/** Reads. Requests made in the same tick are sent to the node as one batch. */
export const publicClient = createPublicClient({
  chain,
  transport: http(rpcUrl, { batch: true }),
  pollingInterval: 1_000,
});

/** Local chain only: lets the demo move the clock forward. */
export const testClient = createTestClient({
  chain,
  mode: "hardhat",
  transport: http(rpcUrl),
});
