import type { Address } from "viem";
import { courtAbi, marketsAbi, oracleAbi, plumbTokenAbi, testUSDAbi, tokenPriceFeedAbi } from "./abis";
import { publicClient } from "./clients";
import { addresses, isLocal, params, treasury } from "./config";
import { capacity, costToCorrupt, stakedValue } from "@/model/security";

export const STATUS = { Open: 0, Resolving: 1, Resolved: 2 } as const;
export const REQUEST = { None: 0, Requested: 1, Proposed: 2, Disputed: 3, Settled: 4 } as const;

export interface RequestView {
  id: bigint;
  securedValue: bigint;
  reward: bigint;
  bond: bigint;
  state: number;
  proposed: number;
  outcome: number;
  proposer: Address;
  disputer: Address;
  proposedAt: number;
  disputeDeadline: number;
  disputeId: bigint;
}

export interface BallotView {
  commitment: `0x${string}`;
  weight: bigint;
  revealed: number;
  claimed: boolean;
}

export interface DisputeView {
  id: bigint;
  requestId: bigint;
  round: number;
  outcome: number;
  commitEnd: number;
  revealEnd: number;
  yesShares: bigint;
  noShares: bigint;
  snapshotShares: bigint;
  rewardPool: bigint;
  correctShares: bigint;
  /** The selected account's vote in the current round. */
  ballot?: BallotView;
}

export interface MarketView {
  id: number;
  question: string;
  closeTime: number;
  lastAccrual: number;
  status: number;
  outcome: number;
  yesPool: bigint;
  noPool: bigint;
  feesPaid: bigint;
  rewardPaid: bigint;
  payoutPot: bigint;
  /** Money held as of the last fee payment. */
  pot: bigint;
  request?: RequestView;
  dispute?: DisputeView;
  position?: { yes: bigint; no: bigint; claimed: boolean; claimable: bigint };
}

export interface AccountView {
  address: Address;
  usd: bigint;
  token: bigint;
  shares: bigint;
  stakedTokens: bigint;
  pendingFees: bigint;
  unstakeTokens: bigint;
  unstakeUnlockAt: number;
  hasOpenVote: boolean;
  faucetClaimed: boolean;
}

export interface Snapshot {
  /** Chain time in seconds when this was read, and the wall-clock moment it was read. */
  chainTime: number;
  fetchedAt: number;
  price: bigint;
  totalShares: bigint;
  stakedTokens: bigint;
  stakedValue: bigint;
  costToCorrupt: bigint;
  capacity: bigint;
  feesToStakers: bigint;
  feesToTreasury: bigint;
  treasuryBalance: bigint;
  markets: MarketView[];
  account?: AccountView;
}

const court = { address: addresses.court, abi: courtAbi } as const;
const markets = { address: addresses.markets, abi: marketsAbi } as const;
const oracle = { address: addresses.oracle, abi: oracleAbi } as const;
const usd = { address: addresses.usd, abi: testUSDAbi } as const;
const token = { address: addresses.token, abi: plumbTokenAbi } as const;
const feed = { address: addresses.feed, abi: tokenPriceFeedAbi } as const;

const ZERO = "0x0000000000000000000000000000000000000000";
const read = publicClient.readContract;

async function chainTime(): Promise<number> {
  // On the local chain the latest block can be old; the pending block carries the current clock.
  if (isLocal) {
    try {
      return Number((await publicClient.getBlock({ blockTag: "pending" })).timestamp);
    } catch {
      /* fall through */
    }
  }
  return Number((await publicClient.getBlock({ blockTag: "latest" })).timestamp);
}

export async function fetchSnapshot(account?: Address): Promise<Snapshot> {
  const [time, price, totalShares, stakedTokens, feesToStakers, feesToTreasury, treasuryBalance, rawMarkets] =
    await Promise.all([
      chainTime(),
      read({ ...feed, functionName: "price" }),
      read({ ...court, functionName: "totalShares" }),
      read({ ...court, functionName: "totalStakedTokens" }),
      read({ ...court, functionName: "totalFeesToStakers" }),
      read({ ...court, functionName: "totalFeesToTreasury" }),
      read({ ...usd, functionName: "balanceOf", args: [treasury] }),
      read({ ...markets, functionName: "getMarkets" }),
    ]);

  const list: MarketView[] = rawMarkets.map((m, i) => ({
    id: i,
    question: m.question,
    closeTime: Number(m.closeTime),
    lastAccrual: Number(m.lastAccrual),
    status: m.status,
    outcome: m.outcome,
    yesPool: m.yesPool,
    noPool: m.noPool,
    feesPaid: m.feesPaid,
    rewardPaid: m.rewardPaid,
    payoutPot: m.payoutPot,
    pot: m.yesPool + m.noPool - m.feesPaid - m.rewardPaid,
  }));

  // Oracle requests, for markets that have asked for an answer.
  await Promise.all(
    list.map(async (m, i) => {
      if (m.status === STATUS.Open) return;
      const id = rawMarkets[i].requestId;
      const r = await read({ ...oracle, functionName: "getRequest", args: [id] });
      const proposedAt = Number(r.proposedAt);
      m.request = {
        id,
        securedValue: r.securedValue,
        reward: r.reward,
        bond: r.bond,
        state: r.state,
        proposed: r.proposed,
        outcome: r.outcome,
        proposer: r.proposer,
        disputer: r.disputer,
        proposedAt,
        disputeDeadline: proposedAt === 0 ? 0 : proposedAt + params.liveness,
        disputeId: r.disputeId,
      };
      if (r.disputer === ZERO) return;
      const d = await read({ ...court, functionName: "getDispute", args: [r.disputeId] });
      m.dispute = {
        id: r.disputeId,
        requestId: d.requestId,
        round: d.round,
        outcome: d.outcome,
        commitEnd: Number(d.commitEnd),
        revealEnd: Number(d.revealEnd),
        yesShares: d.yesShares,
        noShares: d.noShares,
        snapshotShares: d.snapshotShares,
        rewardPool: d.rewardPool,
        correctShares: d.correctShares,
      };
      if (account) {
        const b = await read({ ...court, functionName: "getBallot", args: [r.disputeId, d.round, account] });
        m.dispute.ballot = { commitment: b.commitment, weight: b.weight, revealed: b.revealed, claimed: b.claimed };
      }
    }),
  );

  let accountView: AccountView | undefined;
  if (account) {
    const [usdBal, tokenBal, shares, staked, pendingFees, unstake, hasOpenVote, faucetClaimed] = await Promise.all([
      read({ ...usd, functionName: "balanceOf", args: [account] }),
      read({ ...token, functionName: "balanceOf", args: [account] }),
      read({ ...court, functionName: "sharesOf", args: [account] }),
      read({ ...court, functionName: "stakedTokensOf", args: [account] }),
      read({ ...court, functionName: "pendingFees", args: [account] }),
      read({ ...court, functionName: "unstakes", args: [account] }),
      read({ ...court, functionName: "hasOpenVote", args: [account] }),
      read({ ...token, functionName: "faucetClaimed", args: [account] }),
    ]);
    accountView = {
      address: account,
      usd: usdBal,
      token: tokenBal,
      shares,
      stakedTokens: staked,
      pendingFees,
      unstakeTokens: unstake[0],
      unstakeUnlockAt: Number(unstake[1]),
      hasOpenVote,
      faucetClaimed,
    };
    await Promise.all(
      list.map(async (m) => {
        const [p, claimable] = await Promise.all([
          read({ ...markets, functionName: "positionOf", args: [BigInt(m.id), account] }),
          read({ ...markets, functionName: "claimable", args: [BigInt(m.id), account] }),
        ]);
        m.position = { yes: p.yes, no: p.no, claimed: p.claimed, claimable };
      }),
    );
  }

  const value = stakedValue(stakedTokens, price);
  const cost = costToCorrupt(value);
  return {
    chainTime: time,
    fetchedAt: Date.now(),
    price,
    totalShares,
    stakedTokens,
    stakedValue: value,
    costToCorrupt: cost,
    capacity: capacity(cost, params.safetyBps),
    feesToStakers,
    feesToTreasury,
    treasuryBalance,
    markets: list,
    account: accountView,
  };
}
