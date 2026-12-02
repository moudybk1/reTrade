// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";

/// @title ExposureReactive (Reactive Lasna)
/// @notice Subscribes to three events on two chains and turns each into one callback to
///         ExposureGuard on Unichain Sepolia. No keeper, no relayer.
///           LimitSet        (LimitRegistry, Base Sepolia)   -> onLimitSet
///           OrderFilled     (DemoVenue, Unichain Sepolia)   -> onFill
///           OrderCancelled  (DemoVenue, Unichain Sepolia)   -> onCancel
///         It keeps persistent state (last nonce per market, last filled total per order)
///         so stale or duplicate events never cost a callback.
/// @dev Built against reactive-lib-omni v0.1.0 (commit 3ade0dc).
contract ExposureReactive is AbstractReactive {
    uint256 internal constant LIMIT_SET_TOPIC_0 =
        uint256(keccak256("LimitSet(address,bytes32,uint256,uint256,uint256)"));
    uint256 internal constant ORDER_FILLED_TOPIC_0 =
        uint256(keccak256("OrderFilled(uint256,address,uint256,uint256,uint256)"));
    uint256 internal constant ORDER_CANCELLED_TOPIC_0 =
        uint256(keccak256("OrderCancelled(uint256,address,uint256,uint256)"));

    /// @dev onLimitSet may cancel several bids on the venue, so it gets more gas.
    uint64 internal constant LIMIT_CALLBACK_GAS = 1_000_000;
    uint64 internal constant ORDER_CALLBACK_GAS = 300_000;

    address public immutable owner;
    uint256 public immutable registryChainId;
    address public immutable registry;
    uint256 public immutable venueChainId;
    address public immutable venue;
    address public immutable guard;
    address public immutable trader;

    /// market => last limit nonce forwarded
    mapping(bytes32 => uint256) public lastLimitNonce;
    /// orderId => last cumulative filled total forwarded
    mapping(uint256 => uint256) public lastFilledTotal;
    /// orderId => cancel already forwarded
    mapping(uint256 => bool) public cancelForwarded;

    uint256 public reactions;
    uint256 public callbacksRequested;

    uint8 internal constant KIND_LIMIT = 1;
    uint8 internal constant KIND_FILL = 2;
    uint8 internal constant KIND_CANCEL = 3;

    /// @notice Emitted once per callback request so an indexer can join the three legs of a loop.
    /// @param kind 1 limit, 2 fill, 3 cancel
    /// @param ref market (as uint256) for kind 1, orderId for kinds 2 and 3
    /// @param value limit nonce for kind 1, cumulative filled total for kinds 2 and 3
    /// @param originTxHash tx hash of the origin event (LogRecord.txHash)
    event Forwarded(uint8 indexed kind, uint256 indexed ref, uint256 value, uint256 originChainId, uint256 originTxHash);
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param registryChainId_ Base Sepolia (84532)
    /// @param venueChainId_ Unichain Sepolia (1301); the guard lives on the same chain
    /// @param trader_ only this trader's LimitSet events are forwarded
    constructor(
        uint256 registryChainId_,
        address registry_,
        uint256 venueChainId_,
        address venue_,
        address guard_,
        address trader_
    ) payable {
        owner = msg.sender;
        registryChainId = registryChainId_;
        registry = registry_;
        venueChainId = venueChainId_;
        venue = venue_;
        guard = guard_;
        trader = trader_;

        // LimitSet(address indexed trader, bytes32 indexed market, ...): topic1 = trader
        SYSTEM.subscribe(
            registryChainId_, registry_, LIMIT_SET_TOPIC_0, uint256(uint160(trader_)), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
        // OrderFilled(uint256 indexed orderId, address indexed maker, ...): topic2 = maker = guard
        SYSTEM.subscribe(
            venueChainId_, venue_, ORDER_FILLED_TOPIC_0, REACTIVE_IGNORE, uint256(uint160(guard_)), REACTIVE_IGNORE
        );
        // OrderCancelled(uint256 indexed orderId, address indexed maker, ...): topic2 = maker = guard
        SYSTEM.subscribe(
            venueChainId_, venue_, ORDER_CANCELLED_TOPIC_0, REACTIVE_IGNORE, uint256(uint160(guard_)), REACTIVE_IGNORE
        );
    }

    /// @inheritdoc IReactive
    /// @dev Never reverts on input it does not want: a reverting react() is still billed.
    function react(LogRecord memory log_) external onlySystem {
        reactions += 1;

        if (
            log_.chainId == registryChainId && log_.contractAddress == registry
                && log_.topic0 == LIMIT_SET_TOPIC_0 && log_.topic1 == uint256(uint160(trader))
        ) {
            _onLimitSet(log_);
        } else if (
            log_.chainId == venueChainId && log_.contractAddress == venue
                && log_.topic2 == uint256(uint160(guard))
        ) {
            if (log_.topic0 == ORDER_FILLED_TOPIC_0) {
                _onOrderFilled(log_);
            } else if (log_.topic0 == ORDER_CANCELLED_TOPIC_0) {
                _onOrderCancelled(log_);
            }
        }
    }

    /// @notice Settles outstanding debt from this contract's balance (lREACT / REACT).
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Withdraws unused lREACT / REACT back to an owner-specified address.
    function withdraw(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
        emit Withdrawn(to, amount);
    }

    function _onLimitSet(LogRecord memory log_) internal {
        bytes32 market = bytes32(log_.topic2);
        (uint256 maxLong, uint256 nonce, uint256 originTimestamp) =
            abi.decode(log_.data, (uint256, uint256, uint256));

        if (nonce <= lastLimitNonce[market]) return; // stale or duplicate
        lastLimitNonce[market] = nonce;
        emit Forwarded(KIND_LIMIT, uint256(market), nonce, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onLimitSet(address,bytes32,uint256,uint256,uint256)",
                address(0), // overwritten with this contract's address by Reactive
                market,
                maxLong,
                nonce,
                originTimestamp
            ),
            LIMIT_CALLBACK_GAS
        );
    }

    function _onOrderFilled(LogRecord memory log_) internal {
        uint256 orderId = log_.topic1;
        (, uint256 filledTotal, uint256 originTimestamp) = abi.decode(log_.data, (uint256, uint256, uint256));

        if (filledTotal <= lastFilledTotal[orderId]) return; // stale or duplicate
        lastFilledTotal[orderId] = filledTotal;
        emit Forwarded(KIND_FILL, orderId, filledTotal, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onFill(address,uint256,uint256,uint256)", address(0), orderId, filledTotal, originTimestamp
            ),
            ORDER_CALLBACK_GAS
        );
    }

    function _onOrderCancelled(LogRecord memory log_) internal {
        uint256 orderId = log_.topic1;
        if (cancelForwarded[orderId]) return; // duplicate
        cancelForwarded[orderId] = true;

        (uint256 filledTotal, uint256 originTimestamp) = abi.decode(log_.data, (uint256, uint256));
        if (filledTotal > lastFilledTotal[orderId]) lastFilledTotal[orderId] = filledTotal;
        emit Forwarded(KIND_CANCEL, orderId, filledTotal, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onCancel(address,uint256,uint256,uint256)", address(0), orderId, filledTotal, originTimestamp
            ),
            ORDER_CALLBACK_GAS
        );
    }

    function _requestCallback(bytes memory payload, uint64 gasLimit) internal {
        callbacksRequested += 1;
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: venueChainId,
                recipient: guard,
                gasLimit: gasLimit,
                payload: payload
            })
        );
    }
}
