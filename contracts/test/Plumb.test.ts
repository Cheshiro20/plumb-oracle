import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { DEMO_PARAMS, deploySystem, System, voteCommitment } from "../scripts/lib/system";

const usd = (n: number | string) => ethers.parseUnits(String(n), 6);
const plmb = (n: number | string) => ethers.parseEther(String(n));
const pct = (n: number) => ethers.parseEther(String(n / 100));
const YES = 1;
const NO = 2;
const VOID = 3;
const YEAR = 365 * 24 * 3600;
const salt = (s: string) => ethers.id(s);

async function fixture() {
  const [deployer, treasury, alice, bob, carol, dave, erin, proposer, disputer, whale] = await ethers.getSigners();
  const sys = await deploySystem(DEMO_PARAMS, treasury.address);
  const courtAddr = await sys.court.getAddress();
  const marketsAddr = await sys.markets.getAddress();
  const oracleAddr = await sys.oracle.getAddress();

  // Everybody gets test dollars and approves the contracts that pull them.
  for (const s of [alice, bob, carol, dave, erin, proposer, disputer, whale]) {
    for (let i = 0; i < 5; i++) await sys.usd.mint(s.address, usd(1_000_000));
    await sys.usd.connect(s).approve(marketsAddr, ethers.MaxUint256);
    await sys.usd.connect(s).approve(oracleAddr, ethers.MaxUint256);
    await sys.usd.connect(s).approve(courtAddr, ethers.MaxUint256);
    await sys.token.connect(s).approve(courtAddr, ethers.MaxUint256);
  }
  return { ...sys, deployer, treasury, alice, bob, carol, dave, erin, proposer, disputer, whale };
}

/** Stake 19.4M PLMB across three stakers: UMA's staked total on 13 October 2026. */
async function stakedFixture() {
  const f = await fixture();
  const stakes: [HardhatEthersSigner, number][] = [
    [f.alice, 8_000_000],
    [f.bob, 6_400_000],
    [f.carol, 5_000_000],
  ];
  for (const [s, n] of stakes) {
    await f.token.transfer(s.address, plmb(n));
    await f.court.connect(s).stake(plmb(n));
  }
  return f;
}

async function openMarket(f: System, question = "Did it happen?", seconds = 30 * 24 * 3600) {
  const close = (await time.latest()) + seconds;
  await f.markets.createMarket(question, close);
  return { id: (await f.markets.marketCount()) - 1n, close };
}

describe("SecurityModel", () => {
  it("derives the cap from stake, price and the safety multiple", async () => {
    const f = await loadFixture(stakedFixture);
    // 19.4M PLMB at $0.405
    expect(await f.model.stakedValue()).to.equal(usd(7_857_000));
    // 65% of it
    expect(await f.model.costToCorrupt()).to.equal(usd(5_107_050));
    // divided by 1.5
    expect(await f.model.capacity()).to.equal(usd(3_404_700));
  });

  it("is zero with nothing staked", async () => {
    const f = await loadFixture(fixture);
    expect(await f.model.capacity()).to.equal(0n);
    expect(await f.model.annualRate(usd(1))).to.equal(pct(50));
  });

  it("follows the fee curve: 1% empty, 10% at the kink, 50% at the cap", async () => {
    const f = await loadFixture(stakedFixture);
    expect(await f.model.rateAt(0)).to.equal(pct(1));
    expect(await f.model.rateAt(pct(40))).to.equal(pct(5.5));
    expect(await f.model.rateAt(pct(80))).to.equal(pct(10));
    expect(await f.model.rateAt(pct(90))).to.equal(pct(30));
    expect(await f.model.rateAt(pct(100))).to.equal(pct(50));
    expect(await f.model.rateAt(pct(250))).to.equal(pct(50));
  });

  it("shrinks the cap when the token price falls", async () => {
    const f = await loadFixture(stakedFixture);
    await f.feed.setPrice(202_500n); // half
    expect(await f.model.capacity()).to.equal(usd(1_702_350));
  });

  it("reports a negative safety factor for a market larger than the cost to corrupt", async () => {
    const f = await loadFixture(stakedFixture);
    expect(await f.model.safetyFactor(usd(2_553_525))).to.equal(pct(50));
    // Polymarket's largest sampled market against UMA's stake: (5.1 - 34.2) / 5.1
    expect(await f.model.safetyFactor(usd(34_200_000))).to.be.lessThan(-pct(500));
  });
});

describe("Court: staking and fees", () => {
  it("pays fees in dollars, pro rata, after the treasury's 10%", async () => {
    const f = await loadFixture(fixture);
    await f.token.transfer(f.alice.address, plmb(3000));
    await f.token.transfer(f.bob.address, plmb(1000));
    await f.court.connect(f.alice).stake(plmb(3000));
    await f.court.connect(f.bob).stake(plmb(1000));

    const before = await f.usd.balanceOf(f.treasury.address);
    await f.court.connect(f.dave).notifyFees(usd(1000));
    expect((await f.usd.balanceOf(f.treasury.address)) - before).to.equal(usd(100));
    expect(await f.court.pendingFees(f.alice.address)).to.equal(usd(675));
    expect(await f.court.pendingFees(f.bob.address)).to.equal(usd(225));

    await expect(f.court.connect(f.alice).claimFees()).to.changeTokenBalance(f.usd, f.alice, usd(675));
    expect(await f.court.pendingFees(f.alice.address)).to.equal(0n);
  });

  it("does not pay a late staker for fees that came before", async () => {
    const f = await loadFixture(fixture);
    await f.token.transfer(f.alice.address, plmb(1000));
    await f.token.transfer(f.bob.address, plmb(1000));
    await f.court.connect(f.alice).stake(plmb(1000));
    await f.court.connect(f.dave).notifyFees(usd(1000));
    await f.court.connect(f.bob).stake(plmb(1000));
    await f.court.connect(f.dave).notifyFees(usd(1000));
    expect(await f.court.pendingFees(f.alice.address)).to.equal(usd(1350));
    expect(await f.court.pendingFees(f.bob.address)).to.equal(usd(450));
  });

  it("sends everything to the treasury when nobody is staked", async () => {
    const f = await loadFixture(fixture);
    await expect(f.court.connect(f.dave).notifyFees(usd(500))).to.changeTokenBalance(f.usd, f.treasury, usd(500));
  });

  it("returns stake only after the cooldown", async () => {
    const f = await loadFixture(fixture);
    await f.token.transfer(f.alice.address, plmb(1000));
    await f.court.connect(f.alice).stake(plmb(1000));
    await f.court.connect(f.alice).requestUnstake(plmb(400));
    expect(await f.court.totalStakedTokens()).to.equal(plmb(600));
    await expect(f.court.connect(f.alice).withdraw()).to.be.revertedWith("Court: cooling down");
    await time.increase(DEMO_PARAMS.unstakeCooldown);
    await expect(f.court.connect(f.alice).withdraw()).to.changeTokenBalance(f.token, f.alice, plmb(400));
  });
});

describe("Markets: the cap and the fee", () => {
  it("refuses a bet that would take the pot over the cap (rule 2)", async () => {
    const f = await loadFixture(stakedFixture);
    const { id } = await openMarket(f);
    await f.markets.connect(f.dave).bet(id, true, usd(3_000_000));
    await expect(f.markets.connect(f.erin).bet(id, false, usd(500_000))).to.be.revertedWith(
      "Markets: over security cap",
    );
    await f.markets.connect(f.erin).bet(id, false, usd(400_000));
  });

  it("lets a market grow once more stake arrives", async () => {
    const f = await loadFixture(stakedFixture);
    const { id } = await openMarket(f);
    await f.markets.connect(f.dave).bet(id, true, usd(3_000_000));
    await expect(f.markets.connect(f.erin).bet(id, false, usd(500_000))).to.be.reverted;
    await f.token.transfer(f.whale.address, plmb(5_000_000));
    await f.court.connect(f.whale).stake(plmb(5_000_000));
    await f.markets.connect(f.erin).bet(id, false, usd(500_000));
  });

  it("charges by size and time, and pays the stakers (rules 1 and 3)", async () => {
    const f = await loadFixture(stakedFixture);
    const { id } = await openMarket(f, "Q", 90 * 24 * 3600);
    // 80% of the cap, the kink: 10% a year.
    const pot = usd(2_723_760);
    await f.markets.connect(f.dave).bet(id, true, pot);
    expect(await f.model.annualRate(pot)).to.equal(pct(10));

    const stakersBefore = await f.court.totalFeesToStakers();
    await time.increase(30 * 24 * 3600);
    await f.markets.accrue(id);

    const expected = (pot * 10n * BigInt(30 * 24 * 3600)) / (100n * BigInt(YEAR));
    const m = await f.markets.getMarket(id);
    expect(m.feesPaid).to.be.closeTo(expected, usd(1));
    expect((await f.court.totalFeesToStakers()) - stakersBefore).to.be.closeTo((expected * 9n) / 10n, usd(1));
    expect(await f.markets.potOf(id)).to.equal(pot - m.feesPaid);
  });

  it("charges a small market far less than a large one, per dollar", async () => {
    const f = await loadFixture(stakedFixture);
    const small = await openMarket(f, "small", 90 * 24 * 3600);
    const large = await openMarket(f, "large", 90 * 24 * 3600);
    await f.markets.connect(f.dave).bet(small.id, true, usd(34_047)); // 1% of the cap
    await f.markets.connect(f.dave).bet(large.id, true, usd(3_234_465)); // 95% of the cap
    await time.increase(30 * 24 * 3600);
    await f.markets.accrue(small.id);
    await f.markets.accrue(large.id);
    const s = await f.markets.getMarket(small.id);
    const l = await f.markets.getMarket(large.id);
    const perDollarSmall = (s.feesPaid * 1_000_000n) / usd(34_047);
    const perDollarLarge = (l.feesPaid * 1_000_000n) / usd(3_234_465);
    expect(perDollarLarge).to.be.greaterThan(perDollarSmall * 30n);
  });
});

describe("Resolution without a dispute", () => {
  it("settles after the liveness window and pays the winners", async () => {
    const f = await loadFixture(stakedFixture);
    const { id, close } = await openMarket(f, "Q", 3600);
    await f.markets.connect(f.dave).bet(id, true, usd(600));
    await f.markets.connect(f.erin).bet(id, false, usd(400));

    await expect(f.markets.requestResolution(id)).to.be.revertedWith("Markets: still open");
    await time.increaseTo(close);
    await f.markets.requestResolution(id);
    const m1 = await f.markets.getMarket(id);
    expect(m1.rewardPaid).to.equal(usd(10));

    const bond = (await f.oracle.getRequest(m1.requestId)).bond;
    expect(bond).to.equal(usd(100)); // the minimum
    await f.oracle.connect(f.proposer).propose(m1.requestId, YES);
    await expect(f.oracle.settle(m1.requestId)).to.be.revertedWith("Oracle: window open");
    await time.increase(DEMO_PARAMS.liveness);
    await expect(f.oracle.settle(m1.requestId)).to.changeTokenBalance(f.usd, f.proposer, bond + usd(10));

    const m2 = await f.markets.getMarket(id);
    expect(m2.outcome).to.equal(YES);
    expect(m2.payoutPot).to.equal(usd(1000) - m2.feesPaid - usd(10));
    // Dave held all of YES, so he takes the whole remaining pot.
    await expect(f.markets.connect(f.dave).claim(id)).to.changeTokenBalance(f.usd, f.dave, m2.payoutPot);
    await expect(f.markets.connect(f.erin).claim(id)).to.be.revertedWith("Markets: nothing to claim");
    await expect(f.markets.connect(f.dave).claim(id)).to.be.revertedWith("Markets: claimed");
  });

  it("refunds everyone when nobody backed the winning answer", async () => {
    const f = await loadFixture(stakedFixture);
    const { id, close } = await openMarket(f, "Q", 3600);
    await f.markets.connect(f.dave).bet(id, true, usd(300));
    await f.markets.connect(f.erin).bet(id, true, usd(700));
    await time.increaseTo(close);
    await f.markets.requestResolution(id);
    const req = (await f.markets.getMarket(id)).requestId;
    await f.oracle.connect(f.proposer).propose(req, NO);
    await time.increase(DEMO_PARAMS.liveness);
    await f.oracle.settle(req);
    const m = await f.markets.getMarket(id);
    expect(await f.markets.claimable(id, f.dave.address)).to.equal((usd(300) * m.payoutPot) / usd(1000));
    expect(await f.markets.claimable(id, f.erin.address)).to.equal((usd(700) * m.payoutPot) / usd(1000));
  });

  it("scales the bond with the money the answer decides", async () => {
    const f = await loadFixture(stakedFixture);
    expect(await f.oracle.bondFor(usd(10_000))).to.equal(usd(100));
    expect(await f.oracle.bondFor(usd(1_000_000))).to.equal(usd(5_000));
    expect(await f.oracle.bondFor(usd(34_200_000))).to.equal(usd(171_000));
  });
});

/** A market with $1,000 on YES and $1,000 on NO, closed and waiting for an answer. The truth is NO. */
async function resolvingFixture() {
  const f = await stakedFixture();
  const { id, close } = await openMarket(f, "Was the agreement signed?", 3600);
  await f.markets.connect(f.dave).bet(id, true, usd(1000));
  await f.markets.connect(f.erin).bet(id, false, usd(1000));
  await time.increaseTo(close);
  await f.markets.requestResolution(id);
  const requestId = (await f.markets.getMarket(id)).requestId;
  return { ...f, id, requestId };
}

async function commit(f: System, voter: HardhatEthersSigner, disputeId: bigint, vote: number, round = 1) {
  await f.court.connect(voter).commitVote(disputeId, voteCommitment(vote, salt(voter.address), voter.address, disputeId, round));
}

async function reveal(f: System, voter: HardhatEthersSigner, disputeId: bigint, vote: number) {
  await f.court.connect(voter).revealVote(disputeId, vote, salt(voter.address));
}

describe("Resolution with a dispute", () => {
  it("overturns a wrong answer, pays the disputer and the stakers, and penalizes wrong and absent voters", async () => {
    const f = await loadFixture(resolvingFixture);
    const bond = (await f.oracle.getRequest(f.requestId)).bond;

    await f.oracle.connect(f.proposer).propose(f.requestId, YES); // wrong
    await f.oracle.connect(f.disputer).dispute(f.requestId);
    const disputeId = (await f.oracle.getRequest(f.requestId)).disputeId;

    // Alice (8.0M) and Bob (6.4M) vote NO: 74% of stake. Carol (5.0M) does not vote.
    await commit(f, f.alice, disputeId, NO);
    await commit(f, f.bob, disputeId, NO);
    await expect(f.court.connect(f.alice).revealVote(disputeId, NO, salt(f.alice.address))).to.be.revertedWith(
      "Court: not reveal phase",
    );
    await time.increase(DEMO_PARAMS.commitDuration);
    await expect(f.court.connect(f.alice).revealVote(disputeId, NO, salt("wrong"))).to.be.revertedWith(
      "Court: commitment mismatch",
    );
    await expect(f.court.connect(f.alice).revealVote(disputeId, YES, salt(f.alice.address))).to.be.revertedWith(
      "Court: commitment mismatch",
    );
    await reveal(f, f.alice, disputeId, NO);
    await reveal(f, f.bob, disputeId, NO);
    await expect(f.court.tally(disputeId)).to.be.revertedWith("Court: reveal open");
    await time.increase(DEMO_PARAMS.revealDuration);

    const staked = await f.court.totalStakedTokens();
    const stakerFeesBefore = await f.court.totalFeesToStakers();
    const disputerBefore = await f.usd.balanceOf(f.disputer.address);
    const proposerBefore = await f.usd.balanceOf(f.proposer.address);
    await f.court.tally(disputeId);

    // Money: the disputer gets the bond back, half of the proposer's bond and the reward.
    expect((await f.usd.balanceOf(f.disputer.address)) - disputerBefore).to.equal(bond + bond / 2n + usd(10));
    expect(await f.usd.balanceOf(f.proposer.address)).to.equal(proposerBefore);
    // The other half of the losing bond is a fee: 90% of it reaches the stakers, plus the market's own fee.
    expect((await f.court.totalFeesToStakers()) - stakerFeesBefore).to.be.greaterThanOrEqual(((bond / 2n) * 9n) / 10n);

    // The market follows the Court.
    const m = await f.markets.getMarket(f.id);
    expect(m.outcome).to.equal(NO);
    await expect(f.markets.connect(f.erin).claim(f.id)).to.changeTokenBalance(f.usd, f.erin, m.payoutPot);

    // Stake: everyone is charged 0.1%, and the winning voters split the pool.
    const pool = staked / 1000n;
    const d = await f.court.getDispute(disputeId);
    expect(d.rewardPool).to.equal(pool);
    expect(await f.court.stakedTokensOf(f.carol.address)).to.be.closeTo(plmb(5_000_000 * 0.999), plmb(0.001));

    await f.court.connect(f.alice).claimVoteReward(disputeId);
    await f.court.connect(f.bob).claimVoteReward(disputeId);
    await expect(f.court.connect(f.alice).claimVoteReward(disputeId)).to.be.revertedWith("Court: claimed");
    await expect(f.court.connect(f.carol).claimVoteReward(disputeId)).to.be.revertedWith("Court: not on winning side");

    const alice = await f.court.stakedTokensOf(f.alice.address);
    const bob = await f.court.stakedTokensOf(f.bob.address);
    expect(alice).to.be.greaterThan(plmb(8_000_000));
    expect(bob).to.be.greaterThan(plmb(6_400_000));
    // Nothing was created or destroyed: the penalty moved from Carol to Alice and Bob.
    expect(await f.court.totalStakedTokens()).to.be.closeTo(staked, plmb(0.001));
    expect(await f.token.balanceOf(await f.court.getAddress())).to.equal(staked);
  });

  it("keeps a right answer when the dispute fails, and the proposer is paid", async () => {
    const f = await loadFixture(resolvingFixture);
    const bond = (await f.oracle.getRequest(f.requestId)).bond;
    await f.oracle.connect(f.proposer).propose(f.requestId, NO); // right
    await f.oracle.connect(f.disputer).dispute(f.requestId);
    const disputeId = (await f.oracle.getRequest(f.requestId)).disputeId;
    for (const v of [f.alice, f.bob, f.carol]) await commit(f, v, disputeId, NO);
    await time.increase(DEMO_PARAMS.commitDuration);
    for (const v of [f.alice, f.bob, f.carol]) await reveal(f, v, disputeId, NO);
    await time.increase(DEMO_PARAMS.revealDuration);
    await expect(f.court.tally(disputeId)).to.changeTokenBalances(
      f.usd,
      [f.proposer, f.disputer],
      [bond + bond / 2n + usd(10), 0n],
    );
    expect((await f.markets.getMarket(f.id)).outcome).to.equal(NO);
  });

  it("does not let a voter leave before the dispute is resolved", async () => {
    const f = await loadFixture(resolvingFixture);
    await f.oracle.connect(f.proposer).propose(f.requestId, YES);
    await f.oracle.connect(f.disputer).dispute(f.requestId);
    const disputeId = (await f.oracle.getRequest(f.requestId)).disputeId;
    await commit(f, f.alice, disputeId, NO);
    await commit(f, f.bob, disputeId, NO);
    expect(await f.court.hasOpenVote(f.alice.address)).to.equal(true);
    await expect(f.court.connect(f.alice).requestUnstake(1n)).to.be.revertedWith("Court: vote still open");
    // Carol has not voted, so she can still leave.
    await f.court.connect(f.carol).requestUnstake(plmb(1));

    await time.increase(DEMO_PARAMS.commitDuration);
    await reveal(f, f.alice, disputeId, NO);
    await reveal(f, f.bob, disputeId, NO);
    await time.increase(DEMO_PARAMS.revealDuration);
    await f.court.tally(disputeId);
    expect(await f.court.hasOpenVote(f.alice.address)).to.equal(false);
    await f.court.connect(f.alice).requestUnstake(1n);
  });

  it("runs the vote again without a supermajority, then voids and refunds", async () => {
    const f = await loadFixture(resolvingFixture);
    const bond = (await f.oracle.getRequest(f.requestId)).bond;
    await f.oracle.connect(f.proposer).propose(f.requestId, YES);
    await f.oracle.connect(f.disputer).dispute(f.requestId);
    const disputeId = (await f.oracle.getRequest(f.requestId)).disputeId;
    const stakedBefore = await f.court.totalStakedTokens();

    for (let round = 1; round <= 3; round++) {
      // Alice (41%) says NO, Bob (33%) says YES: neither reaches 65%.
      await commit(f, f.alice, disputeId, NO, round);
      await commit(f, f.bob, disputeId, YES, round);
      await time.increase(DEMO_PARAMS.commitDuration);
      await reveal(f, f.alice, disputeId, NO);
      await reveal(f, f.bob, disputeId, YES);
      await time.increase(DEMO_PARAMS.revealDuration);
      if (round < 3) {
        await f.court.tally(disputeId);
        const d = await f.court.getDispute(disputeId);
        expect(d.round).to.equal(round + 1);
        expect(d.outcome).to.equal(0);
      }
    }
    await expect(f.court.tally(disputeId)).to.changeTokenBalances(f.usd, [f.proposer, f.disputer], [bond, bond]);

    expect((await f.court.getDispute(disputeId)).outcome).to.equal(VOID);
    // No penalty on a void.
    expect(await f.court.totalStakedTokens()).to.equal(stakedBefore);
    const m = await f.markets.getMarket(f.id);
    expect(m.outcome).to.equal(VOID);
    expect(m.rewardPaid).to.equal(0n);
    // $1,000 each, less the same share of the security fee.
    expect(await f.markets.claimable(f.id, f.dave.address)).to.equal(m.payoutPot / 2n);
    expect(await f.markets.claimable(f.id, f.erin.address)).to.equal(m.payoutPot / 2n);
    await f.markets.connect(f.dave).claim(f.id);
    await f.markets.connect(f.erin).claim(f.id);
  });

  it("rejects a ruling that does not come from the Court", async () => {
    const f = await loadFixture(resolvingFixture);
    await f.oracle.connect(f.proposer).propose(f.requestId, YES);
    await f.oracle.connect(f.disputer).dispute(f.requestId);
    await expect(f.oracle.connect(f.whale).onRuling(f.requestId, YES)).to.be.revertedWith("Oracle: not court");
    await expect(f.markets.connect(f.whale).onResolved(f.id, YES)).to.be.revertedWith("Markets: not oracle");
    await expect(f.court.connect(f.whale).openDispute(0)).to.be.revertedWith("Court: not oracle");
  });
});

describe("What the cap is for", () => {
  it("a holder of 65% of the stake can still force a wrong answer, but the pot is smaller than the stake it takes", async () => {
    const f = await loadFixture(fixture);
    // The whale holds 70% of all stake; Alice holds the rest.
    await f.token.transfer(f.whale.address, plmb(14_000_000));
    await f.token.transfer(f.alice.address, plmb(6_000_000));
    await f.court.connect(f.whale).stake(plmb(14_000_000));
    await f.court.connect(f.alice).stake(plmb(6_000_000));

    const cap = await f.model.capacity();
    const { id, close } = await openMarket(f, "Was the agreement signed?", 3600);
    // Honest money fills the market to the cap on NO, the true answer.
    await f.markets.connect(f.dave).bet(id, false, cap - usd(1000));
    // The whale takes the cheap side.
    await f.markets.connect(f.whale).bet(id, true, usd(900));
    await time.increaseTo(close);
    await f.markets.requestResolution(id);
    const requestId = (await f.markets.getMarket(id)).requestId;

    await f.oracle.connect(f.whale).propose(requestId, YES);
    await f.oracle.connect(f.disputer).dispute(requestId);
    const disputeId = (await f.oracle.getRequest(requestId)).disputeId;
    await commit(f, f.whale, disputeId, YES);
    await commit(f, f.alice, disputeId, NO);
    await time.increase(DEMO_PARAMS.commitDuration);
    await reveal(f, f.whale, disputeId, YES);
    await reveal(f, f.alice, disputeId, NO);
    await time.increase(DEMO_PARAMS.revealDuration);
    await f.court.tally(disputeId);

    // The vote can be bought. That is not what the cap prevents.
    const m = await f.markets.getMarket(id);
    expect(m.outcome).to.equal(YES);
    const taken = await f.markets.claimable(id, f.whale.address);
    expect(taken).to.equal(m.payoutPot);

    // What it guarantees: the prize is smaller than the stake that had to be controlled to win it.
    const controlled = ((await f.court.stakedTokensOf(f.whale.address)) * (await f.feed.price())) / 10n ** 18n;
    expect(taken).to.be.lessThan(await f.model.costToCorrupt());
    expect(taken).to.be.lessThan(controlled);
  });
});
