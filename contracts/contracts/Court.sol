// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IRulingReceiver {
    function onRuling(uint256 requestId, uint8 outcome) external;
}

/// @title Court
/// @notice Staking, voting and fee distribution in one contract.
///
///         Voting follows UMA's Data Verification Mechanism on purpose: commit, then reveal, a
///         65% supermajority of staked weight, and a 0.1% penalty on wrong or absent votes that
///         is paid to the voters on the winning side. This project does not try to improve the
///         vote itself.
///
///         What is different is how voters are paid. UMA pays stakers with newly issued tokens.
///         Here stakers are paid in dollars, out of the security fees that markets pay in
///         proportion to the money they hold (see SecurityModel and Markets). Nothing is minted.
///
/// @dev    Stake is held as shares. `index` is the number of tokens one share is worth. A penalty
///         is applied to everybody at once by lowering the index; voters on the winning side
///         then claim the pool that the penalty created, which more than makes up their own
///         share of it.
contract Court is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint8 public constant YES = 1;
    uint8 public constant NO = 2;
    uint8 public constant VOID = 3;

    /// @notice Share of staked weight an answer needs to win a vote.
    uint256 public constant THRESHOLD_BPS = 6500;
    /// @notice Penalty on wrong and absent votes, per resolved dispute.
    uint256 public constant SLASH_BPS = 10;
    /// @notice Share of every security fee that goes to the protocol treasury.
    uint256 public constant PROTOCOL_FEE_BPS = 1000;
    /// @notice Voting rounds before a dispute is declared void and everybody is refunded.
    uint8 public constant MAX_ROUNDS = 3;

    uint256 private constant ONE = 1e18;
    uint256 private constant ACC = 1e36;
    uint256 private constant BPS = 10_000;

    IERC20 public immutable token;
    IERC20 public immutable usd;
    address public immutable treasury;
    uint64 public immutable commitDuration;
    uint64 public immutable revealDuration;
    uint64 public immutable unstakeCooldown;

    address public oracle;
    address private immutable _deployer;

    // ---------------------------------------------------------------- staking

    uint256 public totalShares;
    uint256 public index = ONE;
    mapping(address => uint256) public sharesOf;

    struct Unstake {
        uint256 tokens;
        uint64 unlockAt;
    }

    mapping(address => Unstake) public unstakes;

    // ------------------------------------------------------------------- fees

    uint256 public accUsdPerShare;
    mapping(address => uint256) private _rewardDebt;
    mapping(address => uint256) private _pendingUsd;
    uint256 public totalFeesToStakers;
    uint256 public totalFeesToTreasury;

    // ----------------------------------------------------------------- voting

    struct Dispute {
        uint256 requestId;
        uint8 round;
        uint8 outcome;
        uint64 commitEnd;
        uint64 revealEnd;
        uint256 yesShares;
        uint256 noShares;
        uint256 snapshotShares;
        uint256 rewardPool;
        uint256 correctShares;
    }

    struct Ballot {
        bytes32 commitment;
        uint256 weight;
        uint8 revealed;
        bool claimed;
    }

    Dispute[] private _disputes;
    mapping(uint256 => mapping(uint8 => mapping(address => Ballot))) private _ballots;
    mapping(address => uint256[]) private _openVotes;
    mapping(uint256 => mapping(address => bool)) private _inOpenVotes;

    event Staked(address indexed user, uint256 tokens, uint256 shares);
    event UnstakeRequested(address indexed user, uint256 tokens, uint64 unlockAt);
    event Withdrawn(address indexed user, uint256 tokens);
    event FeesNotified(address indexed from, uint256 toStakers, uint256 toTreasury);
    event FeesClaimed(address indexed user, uint256 amount);
    event DisputeOpened(uint256 indexed disputeId, uint256 indexed requestId, uint64 commitEnd, uint64 revealEnd);
    event VoteCommitted(uint256 indexed disputeId, uint8 round, address indexed voter, uint256 weight);
    event VoteRevealed(uint256 indexed disputeId, uint8 round, address indexed voter, uint8 vote, uint256 weight);
    event RoundRolled(uint256 indexed disputeId, uint8 newRound, uint64 commitEnd, uint64 revealEnd);
    event DisputeResolved(uint256 indexed disputeId, uint8 outcome, uint256 slashedTokens);
    event VoteRewardClaimed(uint256 indexed disputeId, address indexed voter, uint256 tokens);

    constructor(
        IERC20 token_,
        IERC20 usd_,
        address treasury_,
        uint64 commitDuration_,
        uint64 revealDuration_,
        uint64 unstakeCooldown_
    ) {
        require(treasury_ != address(0), "Court: treasury");
        require(commitDuration_ > 0 && revealDuration_ > 0, "Court: durations");
        token = token_;
        usd = usd_;
        treasury = treasury_;
        commitDuration = commitDuration_;
        revealDuration = revealDuration_;
        unstakeCooldown = unstakeCooldown_;
        _deployer = msg.sender;
    }

    /// @notice Wire the oracle once, after it is deployed.
    function setOracle(address oracle_) external {
        require(msg.sender == _deployer, "Court: not deployer");
        require(oracle == address(0), "Court: oracle set");
        require(oracle_ != address(0), "Court: oracle");
        oracle = oracle_;
    }

    // ================================================================ staking

    function stake(uint256 tokens) external nonReentrant {
        require(tokens > 0, "Court: zero");
        uint256 shares = (tokens * ONE) / index;
        require(shares > 0, "Court: too small");
        _settleFees(msg.sender);
        token.safeTransferFrom(msg.sender, address(this), tokens);
        sharesOf[msg.sender] += shares;
        totalShares += shares;
        _resetDebt(msg.sender);
        emit Staked(msg.sender, tokens, shares);
    }

    /// @notice Start leaving. The shares stop counting at once; the tokens come back after the
    ///         cooldown. A staker with a vote in an unresolved dispute cannot leave, so nobody
    ///         can vote and then step out of the way of the penalty.
    function requestUnstake(uint256 shares) external nonReentrant {
        require(shares > 0 && shares <= sharesOf[msg.sender], "Court: shares");
        require(!_pruneOpenVotes(msg.sender), "Court: vote still open");
        _settleFees(msg.sender);
        uint256 tokens = (shares * index) / ONE;
        sharesOf[msg.sender] -= shares;
        totalShares -= shares;
        _resetDebt(msg.sender);
        Unstake storage u = unstakes[msg.sender];
        u.tokens += tokens;
        u.unlockAt = uint64(block.timestamp) + unstakeCooldown;
        emit UnstakeRequested(msg.sender, tokens, u.unlockAt);
    }

    function withdraw() external nonReentrant {
        Unstake storage u = unstakes[msg.sender];
        require(u.tokens > 0, "Court: nothing pending");
        require(block.timestamp >= u.unlockAt, "Court: cooling down");
        uint256 tokens = u.tokens;
        u.tokens = 0;
        token.safeTransfer(msg.sender, tokens);
        emit Withdrawn(msg.sender, tokens);
    }

    // =================================================================== fees

    /// @notice Pay a security fee into the Court. Anyone may call it; Markets and Oracle do.
    ///         The treasury takes its share and the rest is spread over all staked shares.
    function notifyFees(uint256 amount) external {
        if (amount == 0) return;
        usd.safeTransferFrom(msg.sender, address(this), amount);
        uint256 toTreasury = (amount * PROTOCOL_FEE_BPS) / BPS;
        uint256 toStakers = amount - toTreasury;
        if (totalShares == 0) {
            toTreasury = amount;
            toStakers = 0;
        } else {
            accUsdPerShare += (toStakers * ACC) / totalShares;
        }
        totalFeesToStakers += toStakers;
        totalFeesToTreasury += toTreasury;
        usd.safeTransfer(treasury, toTreasury);
        emit FeesNotified(msg.sender, toStakers, toTreasury);
    }

    function claimFees() external nonReentrant {
        _settleFees(msg.sender);
        _resetDebt(msg.sender);
        uint256 amount = _pendingUsd[msg.sender];
        require(amount > 0, "Court: no fees");
        _pendingUsd[msg.sender] = 0;
        usd.safeTransfer(msg.sender, amount);
        emit FeesClaimed(msg.sender, amount);
    }

    // ================================================================= voting

    function openDispute(uint256 requestId) external returns (uint256 disputeId) {
        require(msg.sender == oracle, "Court: not oracle");
        disputeId = _disputes.length;
        uint64 commitEnd = uint64(block.timestamp) + commitDuration;
        uint64 revealEnd = commitEnd + revealDuration;
        _disputes.push(
            Dispute({
                requestId: requestId,
                round: 1,
                outcome: 0,
                commitEnd: commitEnd,
                revealEnd: revealEnd,
                yesShares: 0,
                noShares: 0,
                snapshotShares: 0,
                rewardPool: 0,
                correctShares: 0
            })
        );
        emit DisputeOpened(disputeId, requestId, commitEnd, revealEnd);
    }

    /// @notice Commit a hidden vote. The commitment is
    ///         keccak256(abi.encode(vote, salt, voter, disputeId, round)).
    ///         The voter's weight is their staked shares at this moment.
    function commitVote(uint256 disputeId, bytes32 commitment) external {
        Dispute storage d = _disputes[disputeId];
        require(d.outcome == 0, "Court: resolved");
        require(block.timestamp < d.commitEnd, "Court: commit closed");
        require(commitment != bytes32(0), "Court: empty commitment");
        uint256 weight = sharesOf[msg.sender];
        require(weight > 0, "Court: no stake");
        Ballot storage b = _ballots[disputeId][d.round][msg.sender];
        b.commitment = commitment;
        b.weight = weight;
        if (!_inOpenVotes[disputeId][msg.sender]) {
            _inOpenVotes[disputeId][msg.sender] = true;
            _openVotes[msg.sender].push(disputeId);
        }
        emit VoteCommitted(disputeId, d.round, msg.sender, weight);
    }

    function revealVote(uint256 disputeId, uint8 vote, bytes32 salt) external {
        Dispute storage d = _disputes[disputeId];
        require(d.outcome == 0, "Court: resolved");
        require(block.timestamp >= d.commitEnd && block.timestamp < d.revealEnd, "Court: not reveal phase");
        require(vote == YES || vote == NO, "Court: bad vote");
        Ballot storage b = _ballots[disputeId][d.round][msg.sender];
        require(b.commitment != bytes32(0), "Court: no commitment");
        require(b.revealed == 0, "Court: already revealed");
        require(
            keccak256(abi.encode(vote, salt, msg.sender, disputeId, d.round)) == b.commitment,
            "Court: commitment mismatch"
        );
        // As in UMA, the staked total is fixed when the first vote of the round is revealed.
        if (d.snapshotShares == 0) d.snapshotShares = totalShares;
        b.revealed = vote;
        if (vote == YES) d.yesShares += b.weight;
        else d.noShares += b.weight;
        emit VoteRevealed(disputeId, d.round, msg.sender, vote, b.weight);
    }

    /// @notice Close the round. If one answer holds more than 65% of the staked weight, it wins:
    ///         every staker is charged the penalty and the winning voters can claim the pool.
    ///         Otherwise the vote is run again, and after MAX_ROUNDS the dispute is void.
    function tally(uint256 disputeId) external {
        Dispute storage d = _disputes[disputeId];
        require(d.outcome == 0, "Court: resolved");
        require(block.timestamp >= d.revealEnd, "Court: reveal open");

        uint256 needed = (d.snapshotShares * THRESHOLD_BPS) / BPS;
        uint8 outcome;
        if (d.snapshotShares > 0 && d.yesShares > needed) outcome = YES;
        else if (d.snapshotShares > 0 && d.noShares > needed) outcome = NO;

        if (outcome == 0) {
            if (d.round < MAX_ROUNDS) {
                d.round += 1;
                d.yesShares = 0;
                d.noShares = 0;
                d.snapshotShares = 0;
                d.commitEnd = uint64(block.timestamp) + commitDuration;
                d.revealEnd = d.commitEnd + revealDuration;
                emit RoundRolled(disputeId, d.round, d.commitEnd, d.revealEnd);
                return;
            }
            outcome = VOID;
        }

        uint256 slashed;
        if (outcome != VOID) {
            uint256 stakedTokens = (totalShares * index) / ONE;
            slashed = (stakedTokens * SLASH_BPS) / BPS;
            index = (index * (BPS - SLASH_BPS)) / BPS;
            d.rewardPool = slashed;
            d.correctShares = outcome == YES ? d.yesShares : d.noShares;
        }
        d.outcome = outcome;
        emit DisputeResolved(disputeId, outcome, slashed);

        IRulingReceiver(oracle).onRuling(d.requestId, outcome);
    }

    /// @notice A voter on the winning side takes their part of the penalty pool, as new stake.
    function claimVoteReward(uint256 disputeId) external nonReentrant {
        Dispute storage d = _disputes[disputeId];
        require(d.outcome == YES || d.outcome == NO, "Court: no reward");
        Ballot storage b = _ballots[disputeId][d.round][msg.sender];
        require(b.revealed == d.outcome, "Court: not on winning side");
        require(!b.claimed, "Court: claimed");
        b.claimed = true;
        uint256 tokens = (d.rewardPool * b.weight) / d.correctShares;
        uint256 shares = (tokens * ONE) / index;
        _settleFees(msg.sender);
        sharesOf[msg.sender] += shares;
        totalShares += shares;
        _resetDebt(msg.sender);
        emit VoteRewardClaimed(disputeId, msg.sender, tokens);
    }

    // ================================================================== views

    function totalStakedTokens() public view returns (uint256) {
        return (totalShares * index) / ONE;
    }

    function stakedTokensOf(address user) external view returns (uint256) {
        return (sharesOf[user] * index) / ONE;
    }

    function pendingFees(address user) external view returns (uint256) {
        return _pendingUsd[user] + (sharesOf[user] * accUsdPerShare) / ACC - _rewardDebt[user];
    }

    function disputeCount() external view returns (uint256) {
        return _disputes.length;
    }

    function getDispute(uint256 disputeId) external view returns (Dispute memory) {
        return _disputes[disputeId];
    }

    function getBallot(uint256 disputeId, uint8 round, address voter) external view returns (Ballot memory) {
        return _ballots[disputeId][round][voter];
    }

    /// @notice True while the voter has a vote in a dispute that is not resolved yet.
    function hasOpenVote(address voter) external view returns (bool) {
        uint256[] storage list = _openVotes[voter];
        for (uint256 i = 0; i < list.length; i++) {
            if (_disputes[list[i]].outcome == 0) return true;
        }
        return false;
    }

    // =============================================================== internal

    function _settleFees(address user) private {
        _pendingUsd[user] += (sharesOf[user] * accUsdPerShare) / ACC - _rewardDebt[user];
    }

    function _resetDebt(address user) private {
        _rewardDebt[user] = (sharesOf[user] * accUsdPerShare) / ACC;
    }

    function _pruneOpenVotes(address user) private returns (bool stillOpen) {
        uint256[] storage list = _openVotes[user];
        uint256 i = 0;
        while (i < list.length) {
            uint256 id = list[i];
            if (_disputes[id].outcome != 0) {
                _inOpenVotes[id][user] = false;
                list[i] = list[list.length - 1];
                list.pop();
            } else {
                i++;
            }
        }
        return list.length > 0;
    }
}
