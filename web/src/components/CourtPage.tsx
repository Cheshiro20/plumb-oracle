"use client";

import { useState } from "react";
import Link from "next/link";
import { courtAbi, plumbTokenAbi, testUSDAbi, tokenPriceFeedAbi } from "@/chain/abis";
import { useActors } from "@/chain/actors";
import { addresses, deployer, params, PICK_ACTOR, PROTOCOL_FEE_BPS } from "@/chain/config";
import { liveMarket, useChainNow, useSnapshot } from "@/chain/hooks";
import { STATUS } from "@/chain/snapshot";
import { useTx } from "@/chain/tx";
import { duration, parseTokens, parseUsd, percentFromNumber, tokens, usd, usdExact } from "@/lib/format";
import { BPS, ONE } from "@/model/security";
import { marketStage } from "./market-helpers";
import { Button, Card, Chip, Fact, Field, StatTile } from "./ui";

export function CourtPage() {
  const { data: s } = useSnapshot();
  const now = useChainNow(s);
  const { actor } = useActors();
  const { send, busy } = useTx();
  const [stakeText, setStakeText] = useState("1000");
  const [unstakeText, setUnstakeText] = useState("");
  const [priceText, setPriceText] = useState("");
  if (!s) return <p className="text-sm text-ink-2">Reading the chain…</p>;

  const a = s.account;
  const court = { address: addresses.court, abi: courtAbi } as const;
  const active = s.markets.filter((m) => m.status !== STATUS.Resolved);
  const perYear =
    (active.reduce((sum, m) => {
      const live = liveMarket(m, s, now);
      return sum + (live.pot * live.rate) / ONE;
    }, 0n) *
      (BPS - PROTOCOL_FEE_BPS)) /
    BPS;
  const stakerYield = s.stakedValue > 0n ? Number(perYear) / Number(s.stakedValue) : 0;
  const share = a && s.totalShares > 0n ? Number((a.shares * 10_000n) / s.totalShares) / 10_000 : 0;
  const disputes = s.markets.filter((m) => m.dispute && m.dispute.outcome === 0);

  const stakeAmount = parseTokens(stakeText);
  const unstakeAmount = parseTokens(unstakeText);
  // The contract takes shares; a share is worth slightly less than a token after any penalty.
  const unstakeShares =
    a && unstakeAmount !== null && a.stakedTokens > 0n
      ? unstakeAmount >= a.stakedTokens
        ? a.shares
        : (unstakeAmount * a.shares) / a.stakedTokens
      : 0n;
  const unlockIn = a ? a.unstakeUnlockAt - now : 0;
  const newPrice = parseUsd(priceText);
  const who = actor?.name === "Your wallet" || !actor ? "You" : actor.name;

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight">The Court</h1>
        <p className="mt-3 text-ink-2">
          Stakers lock PLMB here. Their stake carries the votes that settle disputed answers, and it earns the security
          fees that markets pay, in dollars. A staker who votes with the losing side, or does not vote, loses 0.1% of
          their stake to the voters who were right.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Total staked" value={`${tokens(s.stakedTokens)} PLMB`} note={`Worth ${usd(s.stakedValue)}`} />
        <StatTile label="Fees flowing to stakers" value={`${usd(perYear)} a year`} note={`${percentFromNumber(stakerYield)} on stake at today's rates`} />
        <StatTile label="Paid to stakers so far" value={usd(s.feesToStakers)} note={`Treasury received ${usd(s.feesToTreasury)}, its 10%`} />
        <StatTile label="Token price" value={`$${(Number(s.price) / 1e6).toFixed(3)}`} note="Set by hand in this demo" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={actor ? `${who === "You" ? "Your" : `${who}'s`} stake` : "Stake"}>
          {!a ? (
            <p className="text-sm text-ink-2">{PICK_ACTOR} to stake.</p>
          ) : (
            <>
              <dl className="mb-5">
                <Fact label="Staked">
                  {tokens(a.stakedTokens)} PLMB
                  <span className="ml-2 font-normal text-ink-2">{percentFromNumber(share, 1)} of the votes</span>
                </Fact>
                <Fact label="In wallet">{tokens(a.token)} PLMB</Fact>
                <Fact label="Fees to collect">
                  {usdExact(a.pendingFees)}
                  {a.pendingFees > 0n && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void send("Collect fees", { ...court, functionName: "claimFees" })}
                      className="ml-3 font-normal text-accent-ink underline underline-offset-4 disabled:opacity-45"
                    >
                      collect
                    </button>
                  )}
                </Fact>
                {a.unstakeTokens > 0n && (
                  <Fact label="Leaving">
                    {tokens(a.unstakeTokens)} PLMB
                    {unlockIn > 0 ? (
                      <span className="ml-2 font-normal text-ink-2">free in {duration(unlockIn)}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void send("Withdraw", { ...court, functionName: "withdraw" })}
                        className="ml-3 font-normal text-accent-ink underline underline-offset-4 disabled:opacity-45"
                      >
                        withdraw
                      </button>
                    )}
                  </Fact>
                )}
              </dl>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Field label="Stake" value={stakeText} onChange={setStakeText} suffix="PLMB" />
                  <div className="mt-2">
                    <Button
                      disabled={busy !== null || !stakeAmount}
                      onClick={() =>
                        stakeAmount &&
                        void send(
                          `Stake ${tokens(stakeAmount)} PLMB`,
                          { ...court, functionName: "stake", args: [stakeAmount] },
                          { token: addresses.token, spender: addresses.court, amount: stakeAmount },
                        )
                      }
                    >
                      Stake
                    </Button>
                  </div>
                </div>
                <div>
                  <Field
                    label="Leave"
                    value={unstakeText}
                    onChange={setUnstakeText}
                    suffix="PLMB"
                    hint={`Returned after ${duration(params.unstakeCooldown)}.`}
                  />
                  <div className="mt-2">
                    <Button
                      variant="secondary"
                      disabled={busy !== null || unstakeShares === 0n}
                      title={a.hasOpenVote ? "A staker with a vote in an open dispute cannot leave." : undefined}
                      onClick={() => void send("Start leaving", { ...court, functionName: "requestUnstake", args: [unstakeShares] })}
                    >
                      Start leaving
                    </Button>
                  </div>
                </div>
              </div>
              {a.hasOpenVote && (
                <p className="mt-3 text-sm text-ink-2">
                  {who} {who === "You" ? "have" : "has"} a vote in an open dispute, so the stake stays until it is resolved.
                </p>
              )}
            </>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Open disputes">
            {disputes.length === 0 ? (
              <p className="text-sm text-ink-2">
                None. A dispute opens when someone challenges a proposed answer. To see one, close a market, propose the
                wrong answer as one account and dispute it as another.
              </p>
            ) : (
              <ul className="divide-y divide-hairline">
                {disputes.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <Link href={`/markets/${m.id}`} className="text-sm font-medium underline-offset-4 hover:underline">
                      {m.question}
                    </Link>
                    <Chip tone={marketStage(m, now).tone}>
                      {now < m.dispute!.commitEnd ? "Commit phase" : now < m.dispute!.revealEnd ? "Reveal phase" : "Ready to count"}
                    </Chip>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Test tokens">
            <p className="text-sm text-ink-2">Free tokens for trying the demo. They are worth nothing.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy !== null || !a}
                onClick={() => a && void send("Get 10,000 tUSD", { address: addresses.usd, abi: testUSDAbi, functionName: "mint", args: [a.address, 10_000_000_000n] })}
              >
                Get 10,000 tUSD
              </Button>
              <Button
                variant="secondary"
                disabled={busy !== null || !a || a.faucetClaimed}
                title={a?.faucetClaimed ? "Each address can claim once." : undefined}
                onClick={() => void send("Get 1,000 PLMB", { address: addresses.token, abi: plumbTokenAbi, functionName: "claimFaucet" })}
              >
                {a?.faucetClaimed ? "PLMB already claimed" : "Get 1,000 PLMB"}
              </Button>
            </div>
            {a && (
              <p className="mt-3 text-sm text-ink-2">
                Balance: {usd(a.usd)} tUSD, {tokens(a.token)} PLMB.
              </p>
            )}
          </Card>

          {actor && actor.address.toLowerCase() === deployer.toLowerCase() && (
            <Card title="Token price">
              <p className="text-sm text-ink-2">
                The deployer owns the price feed. Changing the price moves the cost of a vote and the cap with it, which
                is the weakness described on the overview page.
              </p>
              <div className="mt-3 flex items-end gap-2">
                <div className="flex-1">
                  <Field label="New price" value={priceText} onChange={setPriceText} suffix="USD" placeholder={(Number(s.price) / 1e6).toFixed(3)} />
                </div>
                <Button
                  disabled={busy !== null || !newPrice}
                  onClick={() => newPrice && void send("Set the token price", { address: addresses.feed, abi: tokenPriceFeedAbi, functionName: "setPrice", args: [newPrice] })}
                >
                  Set price
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
