// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Escrow for commitments denominated in an immutable, standard ERC-20 token.
contract BetOnMe {
    using SafeERC20 for IERC20;

    enum Status { Missing, Active, Achieved, Failed, Refunded }

    struct Commitment {
        address participant;
        address referee;
        address beneficiary;
        uint256 amount;
        uint64 goalDeadline;
        uint64 reviewDeadline;
        bytes32 goalDigest;
        Status status;
    }

    IERC20 public immutable stakingToken;
    uint256 public commitmentCount;
    mapping(uint256 => Commitment) public commitments;

    error InvalidCommitment();
    error NotReferee();
    error ReviewClosed();
    error RefundTooEarly();
    error NotActive();

    event Created(uint256 indexed id, address indexed participant, address indexed referee);
    event Settled(uint256 indexed id, Status status, address indexed recipient, uint256 amount);

    constructor(IERC20 token) {
        if (address(token).code.length == 0) revert InvalidCommitment();
        stakingToken = token;
    }

    function create(
        uint256 amount,
        uint64 goalDeadline,
        uint64 reviewDeadline,
        address referee,
        address beneficiary,
        bytes32 goalDigest
    ) external returns (uint256 id) {
        if (
            amount == 0 || goalDeadline <= block.timestamp || reviewDeadline <= goalDeadline
                || referee == address(0) || referee == msg.sender || beneficiary == address(0)
                || beneficiary == msg.sender || beneficiary == address(this) || goalDigest == bytes32(0)
        ) revert InvalidCommitment();

        id = ++commitmentCount;
        commitments[id] = Commitment(
            msg.sender, referee, beneficiary, amount, goalDeadline, reviewDeadline, goalDigest, Status.Active
        );
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Created(id, msg.sender, referee);
    }

    function resolve(uint256 id, bool achieved) external {
        Commitment storage commitment = commitments[id];
        if (commitment.status != Status.Active) revert NotActive();
        if (msg.sender != commitment.referee) revert NotReferee();
        if (block.timestamp < commitment.goalDeadline || block.timestamp >= commitment.reviewDeadline) {
            revert ReviewClosed();
        }

        _settle(
            id, commitment, achieved ? Status.Achieved : Status.Failed,
            achieved ? commitment.participant : commitment.beneficiary
        );
    }

    function refund(uint256 id) external {
        Commitment storage commitment = commitments[id];
        if (commitment.status != Status.Active) revert NotActive();
        if (block.timestamp < commitment.reviewDeadline) revert RefundTooEarly();

        _settle(id, commitment, Status.Refunded, commitment.participant);
    }

    function _settle(uint256 id, Commitment storage commitment, Status status, address recipient) private {
        commitment.status = status;
        stakingToken.safeTransfer(recipient, commitment.amount);
        emit Settled(id, status, recipient, commitment.amount);
    }
}
