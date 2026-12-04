// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title TokenPriceFeed
/// @notice The dollar price of one PLMB, with 6 decimals (400000 = $0.40).
/// @dev    KNOWN LIMITATION. The security cap is computed from this number, so whoever controls
///         it controls the cap. Here the owner sets it by hand, which is acceptable only for a
///         demo. A production version would read a time-weighted average from a liquid market,
///         and would still have to answer what happens when that price is pushed around.
contract TokenPriceFeed is Ownable {
    uint256 public price;

    event PriceUpdated(uint256 oldPrice, uint256 newPrice);

    constructor(uint256 initialPrice) Ownable(msg.sender) {
        price = initialPrice;
        emit PriceUpdated(0, initialPrice);
    }

    function setPrice(uint256 newPrice) external onlyOwner {
        emit PriceUpdated(price, newPrice);
        price = newPrice;
    }
}
