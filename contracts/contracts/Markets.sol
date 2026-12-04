// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IResolvable} from "./Oracle.sol";

interface IOracle {
    function request(uint256 marketId, uint256 securedValue, uint256 reward) external returns (uint256);
}

interface IFeeSink {
    function notifyFees(uint256 amount) external;
}

interface ISecurityModel {
    function capacity() external view returns (uint256);
    function fee(uint256 pot, uint256 elapsed) external view returns (uint256);
}

/// @title Markets
/// @notice Simple yes/no pool markets, used to show the oracle at work. Bettors put test
///         dollars on YES or NO; when the answer is in, the winning side shares the pot in
///         proportion to its stakes.
///
///         This contract is where the three rules meet real money:
///           - it holds the pot, so it can report exactly how much an answer decides;
///           - it refuses a bet that would take the pot over the security cap (rule 2);
///           - it pays the security fee out of the pot as time passes (rules 1 and 3).
///
/// @dev    Simplification: the fee comes out of the whole pot, so a late bettor shares the cost
///         of the time the earlier money spent in the market. A production market would track
///         this per bettor.
contract Markets is ReentrancyGuard, IResolvable {
    using SafeERC20 for IERC20;

    uint8 public constant YES = 1;
    uint8 public constant NO = 2;
    uint8 public constant VOID = 3;

    /// @notice Flat reward offered to whoever reports the answer, taken from the pot.
    uint256 public constant RESOLUTION_REWARD = 10e6;

    enum Status {
        Open,
        Resolving,
        Resolved
    }

    struct Market {
        string question;
        address creator;
        uint64 closeTime;
        uint64 lastAccrual;
        Status status;
        uint8 outcome;
        uint256 yesPool;
        uint256 noPool;
        uint256 feesPaid;
        uint256 rewardPaid;
        uint256 requestId;
        uint256 payoutPot;
    }

    struct Position {
        uint256 yes;
        uint256 no;
        bool claimed;
    }

    IERC20 public immutable usd;
    address public immutable oracle;
    IFeeSink public immutable court;
    ISecurityModel public immutable model;

    Market[] private _markets;
    mapping(uint256 => mapping(address => Position)) private _positions;

    event MarketCreated(uint256 indexed marketId, address indexed creator, string question, uint64 closeTime);
    event BetPlaced(uint256 indexed marketId, address indexed bettor, bool yes, uint256 amount);
    event FeeAccrued(uint256 indexed marketId, uint256 fee, uint256 potAfter);
    event ResolutionRequested(uint256 indexed marketId, uint256 requestId, uint256 securedValue);
    event MarketResolved(uint256 indexed marketId, uint8 outcome, uint256 payoutPot);
    event Claimed(uint256 indexed marketId, address indexed bettor, uint256 amount);

    constructor(IERC20 usd_, address oracle_, IFeeSink court_, ISecurityModel model_) {
        usd = usd_;
        oracle = oracle_;
        court = court_;
        model = model_;
        usd_.forceApprove(address(court_), type(uint256).max);
        usd_.forceApprove(oracle_, type(uint256).max);
    }

    function createMarket(string calldata question, uint64 closeTime) external returns (uint256 marketId) {
        require(bytes(question).length > 0, "Markets: empty question");
        require(closeTime > block.timestamp, "Markets: close time passed");
        marketId = _markets.length;
        Market storage m = _markets.push();
        m.question = question;
        m.creator = msg.sender;
        m.closeTime = closeTime;
        m.lastAccrual = uint64(block.timestamp);
        emit MarketCreated(marketId, msg.sender, question, closeTime);
    }

    function bet(uint256 marketId, bool yes, uint256 amount) external nonReentrant {
        Market storage m = _markets[marketId];
        require(m.status == Status.Open, "Markets: not open");
        require(block.timestamp < m.closeTime, "Markets: betting closed");
        require(amount > 0, "Markets: zero");
        _accrue(marketId);
        require(_pot(m) + amount <= model.capacity(), "Markets: over security cap");
        usd.safeTransferFrom(msg.sender, address(this), amount);
        Position storage p = _positions[marketId][msg.sender];
        if (yes) {
            m.yesPool += amount;
            p.yes += amount;
        } else {
            m.noPool += amount;
            p.no += amount;
        }
        emit BetPlaced(marketId, msg.sender, yes, amount);
    }

    /// @notice Pay the security fee owed so far. Anyone can call it; bets and resolution do.
    function accrue(uint256 marketId) external nonReentrant {
        _accrue(marketId);
    }

    /// @notice After betting closes, hand the question to the oracle.
    function requestResolution(uint256 marketId) external nonReentrant {
        Market storage m = _markets[marketId];
        require(m.status == Status.Open, "Markets: not open");
        require(block.timestamp >= m.closeTime, "Markets: still open");
        _accrue(marketId);
        uint256 pot = _pot(m);
        uint256 reward = pot < RESOLUTION_REWARD ? pot : RESOLUTION_REWARD;
        m.rewardPaid = reward;
        m.status = Status.Resolving;
        m.requestId = IOracle(oracle).request(marketId, pot - reward, reward);
        emit ResolutionRequested(marketId, m.requestId, pot - reward);
    }

    /// @notice Called by the oracle with the final answer.
    function onResolved(uint256 marketId, uint8 outcome) external {
        require(msg.sender == oracle, "Markets: not oracle");
        Market storage m = _markets[marketId];
        require(m.status == Status.Resolving, "Markets: not resolving");
        _accrue(marketId);
        // On a void the oracle has already sent the reward back.
        if (outcome == VOID) m.rewardPaid = 0;
        m.outcome = outcome;
        m.status = Status.Resolved;
        m.payoutPot = _pot(m);
        emit MarketResolved(marketId, outcome, m.payoutPot);
    }

    function claim(uint256 marketId) external nonReentrant {
        Market storage m = _markets[marketId];
        require(m.status == Status.Resolved, "Markets: not resolved");
        Position storage p = _positions[marketId][msg.sender];
        require(!p.claimed, "Markets: claimed");
        uint256 amount = _payout(m, p);
        require(amount > 0, "Markets: nothing to claim");
        p.claimed = true;
        usd.safeTransfer(msg.sender, amount);
        emit Claimed(marketId, msg.sender, amount);
    }

    // ================================================================== views

    function marketCount() external view returns (uint256) {
        return _markets.length;
    }

    function getMarket(uint256 marketId) external view returns (Market memory) {
        return _markets[marketId];
    }

    function getMarkets() external view returns (Market[] memory) {
        return _markets;
    }

    /// @notice Money the market holds right now, before the fee that has not been paid yet.
    function potOf(uint256 marketId) external view returns (uint256) {
        return _pot(_markets[marketId]);
    }

    /// @notice Fee that has built up since the last payment.
    function pendingFee(uint256 marketId) external view returns (uint256) {
        Market storage m = _markets[marketId];
        if (m.status == Status.Resolved) return 0;
        uint256 pot = _pot(m);
        uint256 owed = model.fee(pot, block.timestamp - m.lastAccrual);
        return owed > pot ? pot : owed;
    }

    function positionOf(uint256 marketId, address bettor) external view returns (Position memory) {
        return _positions[marketId][bettor];
    }

    function claimable(uint256 marketId, address bettor) external view returns (uint256) {
        Market storage m = _markets[marketId];
        Position storage p = _positions[marketId][bettor];
        if (m.status != Status.Resolved || p.claimed) return 0;
        return _payout(m, p);
    }

    // =============================================================== internal

    function _pot(Market storage m) private view returns (uint256) {
        return m.yesPool + m.noPool - m.feesPaid - m.rewardPaid;
    }

    function _accrue(uint256 marketId) private {
        Market storage m = _markets[marketId];
        if (m.status == Status.Resolved) return;
        uint256 elapsed = block.timestamp - m.lastAccrual;
        if (elapsed == 0) return;
        m.lastAccrual = uint64(block.timestamp);
        uint256 pot = _pot(m);
        if (pot == 0) return;
        uint256 owed = model.fee(pot, elapsed);
        if (owed > pot) owed = pot;
        if (owed == 0) return;
        m.feesPaid += owed;
        court.notifyFees(owed);
        emit FeeAccrued(marketId, owed, pot - owed);
    }

    function _payout(Market storage m, Position storage p) private view returns (uint256) {
        uint256 bets = m.yesPool + m.noPool;
        if (bets == 0) return 0;
        uint256 winningPool = m.outcome == YES ? m.yesPool : m.outcome == NO ? m.noPool : 0;
        // A void, or a result nobody backed: everyone gets their share of what is left.
        if (winningPool == 0) return ((p.yes + p.no) * m.payoutPot) / bets;
        uint256 winningStake = m.outcome == YES ? p.yes : p.no;
        return (winningStake * m.payoutPot) / winningPool;
    }
}
