// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICourtStake {
    function totalStakedTokens() external view returns (uint256);
}

interface IPriceFeed {
    function price() external view returns (uint256);
}

/// @title SecurityModel
/// @notice The economic layer, kept in one small contract so it can be read and argued with.
///
///         Rule 1. A market pays a security fee in proportion to the money it holds and the
///                 time it holds it. The fee goes to the stakers who vote on disputes.
///         Rule 2. A market may not hold more than `capacity()`, a fixed fraction of what it
///                 would cost to buy a winning vote.
///         Rule 3. The fee rate rises as a market approaches that cap, slowly at first and
///                 steeply near the top, so the markets that need the security pay for it.
///
/// @dev    Dollar amounts have 6 decimals. Rates and ratios have 18 (1e18 = 100%).
///
///         WHAT THIS DOES NOT COVER. The cap is per market. Someone who has bought a winning
///         vote can use it on several markets that are in dispute at the same time, and the sum
///         of those markets is not capped here. And `costToCorrupt()` is a benchmark, the market
///         value of 65% of the stake at the feed's price, not the price of a real attack.
contract SecurityModel {
    uint256 private constant ONE = 1e18;
    uint256 private constant BPS = 10_000;
    uint256 private constant YEAR = 365 days;

    /// @notice Share of staked weight that wins a vote. Matches Court.THRESHOLD_BPS.
    uint256 public constant CONTROL_BPS = 6500;

    ICourtStake public immutable court;
    IPriceFeed public immutable feed;

    /// @notice Safety multiple in basis points. 15000 means a market may hold at most
    ///         costToCorrupt / 1.5.
    uint256 public immutable safetyBps;
    /// @notice Annual fee rate of an almost empty market.
    uint256 public immutable baseRate;
    /// @notice Rate added between zero utilization and the kink.
    uint256 public immutable slope1;
    /// @notice Rate added between the kink and full utilization.
    uint256 public immutable slope2;
    /// @notice Utilization at which the curve turns steep.
    uint256 public immutable kink;

    constructor(
        ICourtStake court_,
        IPriceFeed feed_,
        uint256 safetyBps_,
        uint256 baseRate_,
        uint256 slope1_,
        uint256 slope2_,
        uint256 kink_
    ) {
        require(safetyBps_ >= BPS, "SecurityModel: safety below 1x");
        require(kink_ > 0 && kink_ < ONE, "SecurityModel: kink");
        court = court_;
        feed = feed_;
        safetyBps = safetyBps_;
        baseRate = baseRate_;
        slope1 = slope1_;
        slope2 = slope2_;
        kink = kink_;
    }

    /// @notice Dollar value of everything staked in the Court.
    function stakedValue() public view returns (uint256) {
        return (court.totalStakedTokens() * feed.price()) / ONE;
    }

    /// @notice Benchmark cost of buying a winning vote: 65% of the staked value.
    function costToCorrupt() public view returns (uint256) {
        return (stakedValue() * CONTROL_BPS) / BPS;
    }

    /// @notice Rule 2. The most money one market may hold.
    function capacity() public view returns (uint256) {
        return (costToCorrupt() * BPS) / safetyBps;
    }

    /// @notice How much of the cap a market of this size uses. 1e18 = exactly at the cap.
    function utilization(uint256 pot) public view returns (uint256) {
        uint256 cap = capacity();
        if (cap == 0) return pot == 0 ? 0 : type(uint256).max;
        return (pot * ONE) / cap;
    }

    /// @notice Rule 3. Annual fee rate for a market of this size.
    function annualRate(uint256 pot) public view returns (uint256) {
        return rateAt(utilization(pot));
    }

    /// @notice The fee curve on its own, for charts and tests.
    function rateAt(uint256 u) public view returns (uint256) {
        if (u >= ONE) return baseRate + slope1 + slope2;
        if (u <= kink) return baseRate + (slope1 * u) / kink;
        return baseRate + slope1 + (slope2 * (u - kink)) / (ONE - kink);
    }

    /// @notice Rule 1. Fee owed by a market of this size over `elapsed` seconds.
    function fee(uint256 pot, uint256 elapsed) external view returns (uint256) {
        return (pot * annualRate(pot) * elapsed) / (ONE * YEAR);
    }

    /// @notice (costToCorrupt - pot) / costToCorrupt, the safety factor used by Anzen.
    ///         Positive means buying the vote costs more than the market holds.
    function safetyFactor(uint256 pot) external view returns (int256) {
        uint256 coc = costToCorrupt();
        if (coc == 0) return pot == 0 ? int256(0) : type(int256).min;
        return ((int256(coc) - int256(pot)) * int256(ONE)) / int256(coc);
    }
}
