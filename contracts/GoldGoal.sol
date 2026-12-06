// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Classroom test token. Each address may claim one free allocation.
contract GoldGoal is ERC20 {
    mapping(address => bool) public claimed;
    error AlreadyClaimed();

    constructor() ERC20("Gold Goal", "GOLDGOAL") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function claim() external {
        if (claimed[msg.sender]) revert AlreadyClaimed();
        claimed[msg.sender] = true;
        _mint(msg.sender, 1_000 * 10 ** 6);
    }
}
