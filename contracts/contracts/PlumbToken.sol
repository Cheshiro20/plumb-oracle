// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title PlumbToken (PLMB)
/// @notice The token staked in the Court. Staked PLMB carries the votes that settle disputed
///         answers, and earns the security fees that markets pay.
/// @dev    The whole supply is minted to the deployer. The faucet below exists only so a visitor
///         to the test deployment can try staking and voting with a small amount; a production
///         deployment would not have it.
contract PlumbToken is ERC20 {
    uint256 public constant INITIAL_SUPPLY = 100_000_000e18;
    uint256 public constant FAUCET_AMOUNT = 1_000e18;

    mapping(address => bool) public faucetClaimed;

    constructor() ERC20("Plumb", "PLMB") {
        _mint(msg.sender, INITIAL_SUPPLY);
    }

    /// @notice One small grant per address, for trying the demo.
    function claimFaucet() external {
        require(!faucetClaimed[msg.sender], "PlumbToken: already claimed");
        faucetClaimed[msg.sender] = true;
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
