// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestUSD
/// @notice A test stablecoin with an open faucet. It stands in for USDC on a test network:
///         bets, bonds, rewards and security fees are all paid in it.
contract TestUSD is ERC20 {
    uint256 public constant FAUCET_MAX = 1_000_000e6;

    constructor() ERC20("Test USD", "tUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint test dollars to any address, up to FAUCET_MAX per call.
    function mint(address to, uint256 amount) external {
        require(amount <= FAUCET_MAX, "TestUSD: faucet limit");
        _mint(to, amount);
    }
}
