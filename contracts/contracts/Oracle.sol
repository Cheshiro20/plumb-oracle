// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IRulingReceiver} from "./Court.sol";

interface ICourt {
    function openDispute(uint256 requestId) external returns (uint256);
    function notifyFees(uint256 amount) external;
}

interface IResolvable {
    function onResolved(uint256 marketId, uint8 outcome) external;
}

/// @title Oracle
/// @notice An optimistic oracle for yes/no questions, in the shape of UMA's: somebody proposes
///         an answer and posts a bond; if nobody disputes it during the liveness window it
///         stands; a dispute, backed by an equal bond, sends the question to the Court.
///
///         Two things differ from the deployment Polymarket uses. The bond grows with the money
///         the answer decides, instead of being a flat amount. And the half of a losing bond
///         that UMA sends to its Store is paid here to the stakers, as one more security fee.
contract Oracle is ReentrancyGuard, IRulingReceiver {
    using SafeERC20 for IERC20;

    uint8 public constant YES = 1;
    uint8 public constant NO = 2;
    uint8 public constant VOID = 3;

    /// @notice Bond as a share of the money the answer decides (0.5%).
    uint256 public constant BOND_BPS = 50;
    uint256 private constant BPS = 10_000;

    enum State {
        None,
        Requested,
        Proposed,
        Disputed,
        Settled
    }

    struct Request {
        address requester;
        uint256 marketId;
        uint256 securedValue;
        uint256 reward;
        uint256 bond;
        State state;
        uint8 proposed;
        uint8 outcome;
        address proposer;
        address disputer;
        uint64 proposedAt;
        uint256 disputeId;
    }

    IERC20 public immutable usd;
    ICourt public immutable court;
    uint256 public immutable minBond;
    uint64 public immutable liveness;

    Request[] private _requests;

    event Requested(uint256 indexed requestId, address indexed requester, uint256 marketId, uint256 securedValue, uint256 bond);
    event Proposed(uint256 indexed requestId, address indexed proposer, uint8 answer, uint64 disputeDeadline);
    event Disputed(uint256 indexed requestId, address indexed disputer, uint256 disputeId);
    event Settled(uint256 indexed requestId, uint8 outcome, address winner, uint256 paidToStakers);

    constructor(IERC20 usd_, ICourt court_, uint256 minBond_, uint64 liveness_) {
        require(liveness_ > 0, "Oracle: liveness");
        usd = usd_;
        court = court_;
        minBond = minBond_;
        liveness = liveness_;
        usd_.forceApprove(address(court_), type(uint256).max);
    }

    /// @notice The bond for an answer that decides `securedValue` dollars.
    function bondFor(uint256 securedValue) public view returns (uint256) {
        uint256 scaled = (securedValue * BOND_BPS) / BPS;
        return scaled > minBond ? scaled : minBond;
    }

    /// @notice Ask for an answer. The caller pays the reward now and is called back with the
    ///         outcome through IResolvable.onResolved.
    function request(uint256 marketId, uint256 securedValue, uint256 reward) external nonReentrant returns (uint256 requestId) {
        requestId = _requests.length;
        uint256 bond = bondFor(securedValue);
        _requests.push(
            Request({
                requester: msg.sender,
                marketId: marketId,
                securedValue: securedValue,
                reward: reward,
                bond: bond,
                state: State.Requested,
                proposed: 0,
                outcome: 0,
                proposer: address(0),
                disputer: address(0),
                proposedAt: 0,
                disputeId: 0
            })
        );
        if (reward > 0) usd.safeTransferFrom(msg.sender, address(this), reward);
        emit Requested(requestId, msg.sender, marketId, securedValue, bond);
    }

    function propose(uint256 requestId, uint8 answer) external nonReentrant {
        Request storage r = _requests[requestId];
        require(r.state == State.Requested, "Oracle: not open");
        require(answer == YES || answer == NO, "Oracle: bad answer");
        r.state = State.Proposed;
        r.proposed = answer;
        r.proposer = msg.sender;
        r.proposedAt = uint64(block.timestamp);
        usd.safeTransferFrom(msg.sender, address(this), r.bond);
        emit Proposed(requestId, msg.sender, answer, r.proposedAt + liveness);
    }

    function dispute(uint256 requestId) external nonReentrant {
        Request storage r = _requests[requestId];
        require(r.state == State.Proposed, "Oracle: nothing to dispute");
        require(block.timestamp < r.proposedAt + liveness, "Oracle: window closed");
        r.state = State.Disputed;
        r.disputer = msg.sender;
        usd.safeTransferFrom(msg.sender, address(this), r.bond);
        r.disputeId = court.openDispute(requestId);
        emit Disputed(requestId, msg.sender, r.disputeId);
    }

    /// @notice Finalize an answer nobody disputed. The proposer gets the bond back and the reward.
    function settle(uint256 requestId) external nonReentrant {
        Request storage r = _requests[requestId];
        require(r.state == State.Proposed, "Oracle: not proposed");
        require(block.timestamp >= r.proposedAt + liveness, "Oracle: window open");
        r.state = State.Settled;
        r.outcome = r.proposed;
        usd.safeTransfer(r.proposer, r.bond + r.reward);
        emit Settled(requestId, r.outcome, r.proposer, 0);
        IResolvable(r.requester).onResolved(r.marketId, r.outcome);
    }

    /// @notice The Court's decision on a disputed answer.
    ///         The side that was right gets its bond, half of the other bond and the reward.
    ///         The other half of the losing bond goes to the stakers.
    ///         On a void, both bonds and the reward are returned.
    function onRuling(uint256 requestId, uint8 outcome) external {
        require(msg.sender == address(court), "Oracle: not court");
        Request storage r = _requests[requestId];
        require(r.state == State.Disputed, "Oracle: not disputed");
        r.state = State.Settled;
        r.outcome = outcome;

        address winner;
        uint256 toStakers;
        if (outcome == VOID) {
            usd.safeTransfer(r.proposer, r.bond);
            usd.safeTransfer(r.disputer, r.bond);
            if (r.reward > 0) usd.safeTransfer(r.requester, r.reward);
        } else {
            winner = r.proposed == outcome ? r.proposer : r.disputer;
            uint256 toWinner = r.bond / 2;
            toStakers = r.bond - toWinner;
            usd.safeTransfer(winner, r.bond + toWinner + r.reward);
            court.notifyFees(toStakers);
        }
        emit Settled(requestId, outcome, winner, toStakers);
        IResolvable(r.requester).onResolved(r.marketId, outcome);
    }

    function requestCount() external view returns (uint256) {
        return _requests.length;
    }

    function getRequest(uint256 requestId) external view returns (Request memory) {
        return _requests[requestId];
    }

    /// @notice Last moment a proposed answer can be disputed. Zero if nothing is proposed.
    function disputeDeadline(uint256 requestId) external view returns (uint64) {
        Request storage r = _requests[requestId];
        return r.proposedAt == 0 ? 0 : r.proposedAt + liveness;
    }
}
