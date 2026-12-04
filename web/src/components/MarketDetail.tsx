"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { encodeAbiParameters, keccak256, toHex, type Address, type Hex } from "viem";
import { courtAbi, marketsAbi, oracleAbi } from "@/chain/abis";
import { useActors } from "@/chain/actors";
import { addresses, BOND_BPS, chainId, MAX_ROUNDS, NO, params, RESOLUTION_REWARD, VOID, YES } from "@/chain/config";
import { curve, liveMarket, useChainNow, useSnapshot } from "@/chain/hooks";
import { REQUEST, STATUS, type DisputeView, type MarketView, type Snapshot } from "@/chain/snapshot";
import { useTx } from "@/chain/tx";
import { dateTime, duration, parseUsd, percent, percentFromNumber, shortAddress, usd, usdExact } from "@/lib/format";
import { BPS, rateAt, utilization } from "@/model/security";
import { answerWord, marketStage } from "./market-helpers";
import { Button, capState, Card, Chip, Fact, Field, Meter } from "./ui";

const kink = Number(params.kink) / 1e18;
const safety = Number(params.safetyBps) / 10_000;

// A hidden vote is kept in this browser, filed under the commitment that is on chain, so the
// reveal always matches what was actually committed.
const voteKey = (commitment: Hex) => `plumb:vote:${chainId}:${addresses.court}:${commitment}`;

function loadVote(commitment: Hex | undefined): { vote: number; salt: Hex } | null {
  if (!commitment || /^0x0+$/.test(commitment)) return null;
  try {
    const raw = window.localStorage.getItem(voteKey(commitment));
    return raw ? (JSON.parse(raw) as { vote: number; salt: Hex }) : null;
  } catch {
    return null;
  }
}

function makeCommitment(vote: number, voter: Address, disputeId: bigint, round: number) {
  const salt = toHex(window.crypto.getRandomValues(new Uint8Array(32)));
  const commitment = keccak256(
    encodeAbiParameters(
      [{ type: "uint8" }, { type: "bytes32" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }],
      [vote, salt, voter, disputeId, round],
    ),
  );
  window.localStorage.setItem(voteKey(commitment), JSON.stringify({ vote, salt }));
  return commitment;
}

export function MarketDetail() {
  const { id } = useParams<{ id: string }>();
  const { data: s } = useSnapshot();
  const now = useChainNow(s);
  if (!s) return <p className="text-sm text-ink-2">Reading the chain…</p>;
  const m = s.markets[Number(id)];
  if (!m) {
    return (
      <div>
        <p className="text-sm text-ink-2">There is no market number {id}.</p>
        <Link href="/" className="mt-2 inline-block text-sm text-accent-ink underline underline-offset-4">
          Back to all markets
        </Link>
      </div>
    );
  }
  return <MarketBody m={m} s={s} now={now} />;
}

function MarketBody({ m, s, now }: { m: MarketView; s: Snapshot; now: number }) {
  const { send, busy } = useTx();
  const live = liveMarket(m, s, now);
  const u = Number(live.utilization) / 1e18;
  const stage = marketStage(m, now);
  const state = capState(u, kink);
  const resolved = m.status === STATUS.Resolved;
  const bets = m.yesPool + m.noPool;
  const yesShare = bets > 0n ? Number((m.yesPool * 10_000n) / bets) / 100 : 0;
  const scaledBond = (live.pot * BOND_BPS) / BPS;
  const bond = m.request?.bond ?? (scaledBond > params.minBond ? scaledBond : params.minBond);
  const bettingOpen = m.status === STATUS.Open && now < m.closeTime;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-ink-2 underline-offset-4 hover:text-ink hover:underline">
          ← All markets
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{m.question}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
          <Chip tone={stage.tone}>{stage.label}</Chip>
          <span>
            {bettingOpen ? `Betting closes ${dateTime(m.closeTime)}, in ${duration(m.closeTime - now)}` : `Betting closed ${dateTime(m.closeTime)}`}
          </span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="Money at stake" aside={resolved ? "Final" : "Falls slowly as the security fee is paid"}>
            <p className="text-3xl font-semibold tracking-tight">{usdExact(live.pot)}</p>
            {bets > 0n && (
              <>
                <div className="mt-4 flex h-2 w-full gap-0.5" role="img" aria-label={`${yesShare.toFixed(0)}% of bets are on YES`}>
                  {m.yesPool > 0n && <div className="h-2 rounded-full bg-accent" style={{ width: `${yesShare}%` }} />}
                  {m.noPool > 0n && <div className="h-2 flex-1 rounded-full bg-series-2" />}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-4 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm bg-accent" aria-hidden="true" />
                    <dt className="text-ink-2">Bet on YES</dt>
                    <dd className="ml-auto font-medium tabular-nums">{usd(m.yesPool)}</dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm bg-series-2" aria-hidden="true" />
                    <dt className="text-ink-2">Bet on NO</dt>
                    <dd className="ml-auto font-medium tabular-nums">{usd(m.noPool)}</dd>
                  </div>
                </dl>
              </>
            )}
          </Card>

          <Card title="Security" aside={!resolved && <Chip tone={state.tone}>{state.label}</Chip>}>
            {!resolved && (
              <div className="mb-4">
                <Meter ratio={u} tone={state.tone === "good" ? "accent" : state.tone} label="Share of the cap in use" mark={kink} />
                <p className="mt-1.5 text-sm text-ink-2">
                  {percent(live.utilization, 0)} of the {usd(s.capacity)} cap. The tick marks {percentFromNumber(kink, 0)}, where
                  the fee turns steep.
                </p>
              </div>
            )}
            <dl>
              {!resolved && <Fact label="Fee rate now">{percent(live.rate)} a year</Fact>}
              <Fact label="Security fees paid so far">
                {usdExact(m.feesPaid + live.pendingFee)}
                {live.pendingFee >= 10_000n && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void send("Collect the fee", { address: addresses.markets, abi: marketsAbi, functionName: "accrue", args: [BigInt(m.id)] })}
                    className="ml-3 font-normal text-accent-ink underline underline-offset-4 disabled:opacity-45"
                  >
                    pay {usd(live.pendingFee)} to stakers now
                  </button>
                )}
              </Fact>
              <Fact label="Cost to buy a winning vote">{usd(s.costToCorrupt)}</Fact>
              {!resolved && s.costToCorrupt > 0n && (
                <Fact label="Prize compared with the cost of a vote">
                  {percentFromNumber(Number(live.pot) / Number(s.costToCorrupt))}
                  <span className="ml-2 font-normal text-ink-2">rule 2 keeps this under {percentFromNumber(1 / safety, 0)}</span>
                </Fact>
              )}
              <Fact label="Bond to propose or dispute an answer">
                {usd(bond)}
                <span className="ml-2 font-normal text-ink-2">0.5% of the money at stake, at least {usd(params.minBond)}</span>
              </Fact>
            </dl>
          </Card>

          <Resolution m={m} s={s} now={now} bond={bond} />
        </div>

        <div className="space-y-4">
          {bettingOpen && <BetCard m={m} s={s} pot={live.pot} />}
          <PositionCard m={m} />
        </div>
      </div>
    </div>
  );
}

function BetCard({ m, s, pot }: { m: MarketView; s: Snapshot; pot: bigint }) {
  const { send, busy } = useTx();
  const [text, setText] = useState("1000");
  const amount = parseUsd(text);
  const room = s.capacity > pot ? s.capacity - pot : 0n;
  const over = amount !== null && amount > room;
  const after = amount !== null ? rateAt(utilization(pot + amount, s.capacity), curve) : null;

  const bet = (yes: boolean) => {
    if (amount === null || amount === 0n) return;
    void send(
      `Bet ${usd(amount)} on ${yes ? "YES" : "NO"}`,
      { address: addresses.markets, abi: marketsAbi, functionName: "bet", args: [BigInt(m.id), yes, amount] },
      { token: addresses.usd, spender: addresses.markets, amount },
    );
  };

  return (
    <Card title="Place a bet">
      <Field
        label="Amount"
        value={text}
        onChange={setText}
        suffix="tUSD"
        hint={
          <>
            Room under the cap: {usd(room)}.{s.account && <> Your balance: {usd(s.account.usd)}.</>}
          </>
        }
      />
      {over ? (
        <p className="mt-3 text-sm text-ink-2">
          <span className="font-medium text-ink">This bet is larger than the room left.</span> The contract will refuse
          it under rule 2. You can send it to see the refusal.
        </p>
      ) : (
        after !== null && amount !== null && amount > 0n && (
          <p className="mt-3 text-sm text-ink-2">After this bet the market would pay {percent(after)} a year.</p>
        )
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button onClick={() => bet(true)} disabled={busy !== null || !amount}>
          Bet on YES
        </Button>
        <Button onClick={() => bet(false)} disabled={busy !== null || !amount}>
          Bet on NO
        </Button>
      </div>
    </Card>
  );
}

function PositionCard({ m }: { m: MarketView }) {
  const { send, busy } = useTx();
  const { actor } = useActors();
  const p = m.position;
  if (!actor) {
    return (
      <Card title="Your position">
        <p className="text-sm text-ink-2">Choose an account to see its bets.</p>
      </Card>
    );
  }
  const has = p && (p.yes > 0n || p.no > 0n);
  return (
    <Card title={`${actor.name === "Your wallet" ? "Your" : `${actor.name}'s`} position`}>
      {!has ? (
        <p className="text-sm text-ink-2">No bets in this market.</p>
      ) : (
        <dl>
          {p.yes > 0n && <Fact label="On YES">{usd(p.yes)}</Fact>}
          {p.no > 0n && <Fact label="On NO">{usd(p.no)}</Fact>}
          {m.status === STATUS.Resolved && <Fact label={p.claimed ? "Paid out" : "To collect"}>{p.claimed ? "Yes" : usdExact(p.claimable)}</Fact>}
        </dl>
      )}
      {has && m.status === STATUS.Resolved && !p.claimed && p.claimable > 0n && (
        <div className="mt-4">
          <Button
            disabled={busy !== null}
            onClick={() => void send(`Collect ${usd(p.claimable)}`, { address: addresses.markets, abi: marketsAbi, functionName: "claim", args: [BigInt(m.id)] })}
          >
            Collect {usd(p.claimable)}
          </Button>
        </div>
      )}
    </Card>
  );
}

function Resolution({ m, s, now, bond }: { m: MarketView; s: Snapshot; now: number; bond: bigint }) {
  const { send, busy } = useTx();
  const { actors } = useActors();
  const who = (a: Address) => actors.find((x) => x.address.toLowerCase() === a.toLowerCase())?.name ?? shortAddress(a);
  const r = m.request;
  const oracle = { address: addresses.oracle, abi: oracleAbi } as const;
  const bondAllowance = { token: addresses.usd, spender: addresses.oracle, amount: bond };

  const steps = [
    { label: "Betting", done: m.status !== STATUS.Open || now >= m.closeTime },
    { label: "Answer requested", done: r !== undefined },
    { label: "Answer proposed", done: r !== undefined && r.state >= REQUEST.Proposed },
    m.dispute
      ? { label: "Stakers' vote", done: m.dispute.outcome !== 0 }
      : { label: "Dispute window", done: r !== undefined && r.state === REQUEST.Settled },
    { label: "Resolved", done: m.status === STATUS.Resolved },
  ];
  const current = steps.findIndex((x) => !x.done);

  let body: ReactNode;
  if (m.status === STATUS.Open && now < m.closeTime) {
    body = <p className="text-sm text-ink-2">Betting is open. Once it closes, anyone can ask the oracle for the answer.</p>;
  } else if (m.status === STATUS.Open) {
    body = (
      <>
        <p className="text-sm text-ink-2">
          Betting has closed. Asking the oracle sets aside a {usd(RESOLUTION_REWARD)} reward from the pot for whoever
          reports the answer.
        </p>
        <Actions>
          <Button
            disabled={busy !== null}
            onClick={() => void send("Ask the oracle", { address: addresses.markets, abi: marketsAbi, functionName: "requestResolution", args: [BigInt(m.id)] })}
          >
            Ask the oracle for the answer
          </Button>
        </Actions>
      </>
    );
  } else if (r && r.state === REQUEST.Requested) {
    body = (
      <>
        <p className="text-sm text-ink-2">
          Anyone can propose the answer by posting a {usd(r.bond)} bond. If nobody disputes it within{" "}
          {duration(params.liveness)}, it stands and the proposer gets the bond back with the {usd(r.reward)} reward.
        </p>
        <Actions>
          {[YES, NO].map((a) => (
            <Button
              key={a}
              disabled={busy !== null}
              onClick={() => void send(`Propose ${answerWord(a)}`, { ...oracle, functionName: "propose", args: [r.id, a] }, bondAllowance)}
            >
              Propose {answerWord(a)}
            </Button>
          ))}
        </Actions>
      </>
    );
  } else if (r && r.state === REQUEST.Proposed) {
    const left = r.disputeDeadline - now;
    body = (
      <>
        <p className="text-sm text-ink-2">
          <span className="font-medium text-ink">
            {who(r.proposer)} proposed {answerWord(r.proposed)}
          </span>{" "}
          and posted a {usd(r.bond)} bond.{" "}
          {left > 0
            ? `It stands unless someone disputes it in the next ${duration(left)}. A dispute needs an equal bond and sends the question to the stakers.`
            : "Nobody disputed it in time. Anyone can now settle it."}
        </p>
        <Actions>
          {left > 0 ? (
            <Button disabled={busy !== null} onClick={() => void send("Dispute the answer", { ...oracle, functionName: "dispute", args: [r.id] }, bondAllowance)}>
              Dispute it with a {usd(r.bond)} bond
            </Button>
          ) : (
            <Button disabled={busy !== null} onClick={() => void send("Settle", { ...oracle, functionName: "settle", args: [r.id] })}>
              Settle as {answerWord(r.proposed)}
            </Button>
          )}
        </Actions>
      </>
    );
  } else if (r && m.dispute && m.dispute.outcome === 0) {
    body = <Vote d={m.dispute} s={s} now={now} proposed={r.proposed} proposer={who(r.proposer)} disputer={who(r.disputer)} />;
  } else if (r && m.status === STATUS.Resolved) {
    const toStakers = r.bond - r.bond / 2n;
    body = (
      <div className="space-y-2 text-sm text-ink-2">
        <p>
          <span className="font-medium text-ink">The answer is {answerWord(m.outcome)}.</span>{" "}
          {m.outcome === VOID
            ? "The stakers could not reach 65% in three rounds, so every bet and both bonds were returned."
            : `The winning side shares ${usd(m.payoutPot)}.`}
        </p>
        {m.dispute && m.outcome !== VOID && (
          <p>
            {who(r.proposer)} proposed {answerWord(r.proposed)} and {who(r.disputer)} disputed it. The stakers voted{" "}
            {answerWord(m.dispute.outcome)}, so {r.proposed === m.dispute.outcome ? who(r.proposer) : who(r.disputer)}{" "}
            received their bond, half of the other bond and the reward. The other half, {usd(toStakers)}, was paid to
            the stakers as a fee.
          </p>
        )}
        {!m.dispute && <p>Nobody disputed {who(r.proposer)}&apos;s answer, so no vote was needed.</p>}
        {m.dispute && <VoteReward d={m.dispute} />}
      </div>
    );
  }

  return (
    <Card title="Resolution">
      <ol className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {steps.map((step, i) => (
          <li key={step.label} className={`flex items-center gap-1.5 ${i === current ? "font-medium text-ink" : "text-ink-2"}`}>
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: step.done ? "var(--good)" : i === current ? "var(--accent)" : "var(--axis)" }}
            />
            {step.label}
            <span className="sr-only">{step.done ? " (done)" : i === current ? " (now)" : ""}</span>
          </li>
        ))}
      </ol>
      {body}
    </Card>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-4 flex flex-wrap gap-2">{children}</div>;
}

function Vote({ d, s, now, proposed, proposer, disputer }: { d: DisputeView; s: Snapshot; now: number; proposed: number; proposer: string; disputer: string }) {
  const { send, busy } = useTx();
  const { actor } = useActors();
  const court = { address: addresses.court, abi: courtAbi } as const;
  const phase = now < d.commitEnd ? "commit" : now < d.revealEnd ? "reveal" : "tally";
  const base = d.snapshotShares > 0n ? d.snapshotShares : s.totalShares;
  const share = (v: bigint) => (base > 0n ? Number((v * 10_000n) / base) / 10_000 : 0);
  const weight = s.account && s.totalShares > 0n ? Number((s.account.shares * 10_000n) / s.totalShares) / 10_000 : 0;
  const ballot = d.ballot;
  const committed = ballot !== undefined && !/^0x0+$/.test(ballot.commitment);
  const saved = loadVote(ballot?.commitment);

  const commit = (vote: number) => {
    if (!actor) return;
    const commitment = makeCommitment(vote, actor.address, d.id, d.round);
    void send(`Commit a hidden vote`, { ...court, functionName: "commitVote", args: [d.id, commitment] });
  };

  return (
    <div>
      <p className="text-sm text-ink-2">
        <span className="font-medium text-ink">
          {proposer} proposed {answerWord(proposed)} and {disputer} disputed it.
        </span>{" "}
        The stakers decide. An answer needs more than 65% of the staked weight. Round {d.round} of {MAX_ROUNDS}.
      </p>

      <div className="mt-4 rounded-lg border border-hairline p-4">
        <p className="text-sm font-medium">
          {phase === "commit" && `Commit phase: votes are hidden. Closes in ${duration(d.commitEnd - now)}.`}
          {phase === "reveal" && `Reveal phase: voters open their votes. Closes in ${duration(d.revealEnd - now)}.`}
          {phase === "tally" && "Voting is over. Anyone can count the votes."}
        </p>

        {phase !== "commit" && (
          <div className="mt-3 space-y-3">
            {[
              { name: "YES", v: d.yesShares },
              { name: "NO", v: d.noShares },
            ].map((row) => (
              <div key={row.name} className="grid grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                <span className="font-medium">{row.name}</span>
                <Meter ratio={share(row.v)} tone="accent" label={`Revealed weight for ${row.name}`} mark={0.65} />
                <span className="text-right tabular-nums">{percentFromNumber(share(row.v), 1)}</span>
              </div>
            ))}
            <p className="text-xs text-ink-2">Share of all staked weight revealed for each answer. The tick is the 65% an answer must pass.</p>
          </div>
        )}

        <div className="mt-4 border-t border-hairline pt-4">
          {!actor || !s.account || s.account.shares === 0n ? (
            phase === "tally" ? null : (
              <p className="text-sm text-ink-2">
                {actor ? `${actor.name} has no stake, so cannot vote.` : "Choose an account that has stake to vote."} Switch to a
                staker to take part.
              </p>
            )
          ) : phase === "commit" ? (
            <>
              <p className="text-sm text-ink-2">
                {committed
                  ? `${actor.name} has committed a hidden vote${saved ? ` for ${answerWord(saved.vote)}` : ""}. It can be changed until the phase closes.`
                  : `${actor.name} votes with ${percentFromNumber(weight, 1)} of the staked weight.`}
              </p>
              <Actions>
                {[YES, NO].map((a) => (
                  <Button key={a} variant={committed && saved?.vote === a ? "primary" : committed ? "secondary" : "primary"} disabled={busy !== null} onClick={() => commit(a)}>
                    Vote {answerWord(a)}
                  </Button>
                ))}
              </Actions>
            </>
          ) : phase === "reveal" ? (
            !committed ? (
              <p className="text-sm text-ink-2">{actor.name} did not commit a vote in this round and will be charged the 0.1% penalty for being absent.</p>
            ) : ballot.revealed !== 0 ? (
              <p className="text-sm text-ink-2">
                {actor.name} revealed {answerWord(ballot.revealed)}.
              </p>
            ) : saved ? (
              <Actions>
                <Button
                  disabled={busy !== null}
                  onClick={() => void send(`Reveal the vote`, { ...court, functionName: "revealVote", args: [d.id, saved.vote, saved.salt] })}
                >
                  Reveal {actor.name}&apos;s vote for {answerWord(saved.vote)}
                </Button>
              </Actions>
            ) : (
              <p className="text-sm text-ink-2">
                This browser does not hold the secret for {actor.name}&apos;s vote, so it cannot be revealed from here. Reveal it
                from the browser that committed it.
              </p>
            )
          ) : null}

          {phase === "tally" && (
            <Actions>
              <Button disabled={busy !== null} onClick={() => void send("Count the votes", { ...court, functionName: "tally", args: [d.id] })}>
                Count the votes
              </Button>
            </Actions>
          )}
        </div>
      </div>
    </div>
  );
}

function VoteReward({ d }: { d: DisputeView }) {
  const { send, busy } = useTx();
  const { actor } = useActors();
  const b = d.ballot;
  if (!actor || !b || d.outcome === VOID || b.revealed !== d.outcome) return null;
  if (b.claimed) return <p>{actor.name} voted with the winning side and has collected the reward.</p>;
  const reward = d.correctShares > 0n ? (d.rewardPool * b.weight) / d.correctShares : 0n;
  return (
    <div>
      <p>
        {actor.name} voted with the winning side. Wrong and absent voters paid a 0.1% penalty, and {actor.name}&apos;s part of
        it is {(Number(reward) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 0 })} PLMB.
      </p>
      <Actions>
        <Button disabled={busy !== null} onClick={() => void send("Collect the vote reward", { address: addresses.court, abi: courtAbi, functionName: "claimVoteReward", args: [d.id] })}>
          Collect the vote reward
        </Button>
      </Actions>
    </div>
  );
}
