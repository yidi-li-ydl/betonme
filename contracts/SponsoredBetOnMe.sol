// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Escrow for commitments denominated in an immutable, standard ERC-20 token.
contract SponsoredBetOnMe is EIP712 {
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

    bytes32 private constant VERDICT_TYPEHASH = keccak256("Verdict(uint256 commitmentId,bool achieved)");

    IERC20 public immutable stakingToken;
    mapping(uint256 => uint256) public settlementBudget;
    uint256 public commitmentCount;
    mapping(uint256 => Commitment) public commitments;

    error InvalidCommitment();
    error InvalidRefereeSignature();
    error SettlementFeeTransferFailed();
    error ReviewClosed();
    error RefundTooEarly();
    error NotActive();

    event Created(uint256 indexed id, address indexed participant, address indexed referee);
    event Settled(uint256 indexed id, Status status, address indexed recipient, uint256 amount);

    constructor(IERC20 token) EIP712("BetOnMe", "2") {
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
    ) external payable returns (uint256 id) {
        if (
            msg.value == 0 || amount == 0 || goalDeadline <= block.timestamp || reviewDeadline <= goalDeadline
                || referee == address(0) || referee == msg.sender || beneficiary == address(0)
                || beneficiary == msg.sender || beneficiary == address(this) || goalDigest == bytes32(0)
        ) revert InvalidCommitment();

        id = ++commitmentCount;
        commitments[id] = Commitment(
            msg.sender, referee, beneficiary, amount, goalDeadline, reviewDeadline, goalDigest, Status.Active
        );
        settlementBudget[id] = msg.value;
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Created(id, msg.sender, referee);
    }

    function resolve(uint256 id, bool achieved, bytes calldata signature) external {
        Commitment storage commitment = commitments[id];
        if (commitment.status != Status.Active) revert NotActive();
        if (block.timestamp < commitment.goalDeadline || block.timestamp >= commitment.reviewDeadline) {
            revert ReviewClosed();
        }

        bytes32 verdict = _hashTypedDataV4(keccak256(abi.encode(VERDICT_TYPEHASH, id, achieved)));
        if (ECDSA.recover(verdict, signature) != commitment.referee) {
            revert InvalidRefereeSignature();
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
        uint256 fee = settlementBudget[id];
        delete settlementBudget[id];
        stakingToken.safeTransfer(recipient, commitment.amount);
        (bool paid,) = msg.sender.call{value: fee}("");
        if (!paid) revert SettlementFeeTransferFailed();
        emit Settled(id, status, recipient, commitment.amount);
    }
}
