// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";

interface IDemoVenue {
    function placeBid(bytes32 market, uint256 price, uint256 qty) external returns (uint256 orderId);
    function cancel(uint256 orderId) external returns (uint256 filledTotal);
}

/// @title ExposureGuard (Unichain Sepolia, destination)
/// @notice The execution account. All three reTrade strategies place bids through it, so
///         one shared long limit applies across them: filled + open <= limit.
///         - Reservation is synchronous: room is reserved in the same tx that places the order.
///         - The limit, fills and venue-side cancels arrive as Reactive callbacks.
///         - Until a limit callback arrives the limit is 0, so every order is rejected (fail closed).
/// @dev Built against reactive-lib-omni v0.1.0 (commit 3ade0dc).
contract ExposureGuard is AbstractCallback {
    uint8 public constant STRATEGY_MM = 1;
    uint8 public constant STRATEGY_TWAP = 2;
    uint8 public constant STRATEGY_AGENTIC = 3;

    uint8 internal constant REASON_OPERATOR = 1;
    uint8 internal constant REASON_LIMIT_LOWERED = 2;
    uint8 internal constant REASON_VENUE = 3;

    /// @dev Bound gas in the limit callback: cancel at most 8 live bids per call.
    ///      enforce() is public so anyone can continue if more remain.
    ///      Measure the worst case with `forge test --gas-report` against the callback gas limit.
    uint256 public constant MAX_ENFORCE_SCAN = 60;
    uint256 public constant MAX_ENFORCE_CANCELS = 8;

    struct Book {
        uint256 limit;
        uint256 limitNonce;
        uint256 filled;
        uint256 open;
    }

    struct Reservation {
        bytes32 market;
        uint8 strategy;
        uint256 reserved;
        uint256 filledSeen;
        bool live;
    }

    address public immutable owner;
    IDemoVenue public immutable venue;
    address public operator;
    bool public paused;
    uint256 private _locked = 1;

    mapping(bytes32 => Book) public books;
    mapping(uint256 => Reservation) public reservations;
    mapping(bytes32 => uint256[]) internal _orderIds;
    mapping(bytes32 => uint256) internal _liveTail;
    mapping(uint256 => uint256) internal _prevLive;
    mapping(uint256 => uint256) internal _nextLive;

    /// @dev accepted < requested means the order was trimmed to the remaining room.
    event Reserved(
        bytes32 indexed market,
        uint8 indexed strategy,
        uint256 indexed orderId,
        uint256 requested,
        uint256 accepted,
        uint256 remainingAfter,
        uint256 timestamp
    );
    event Rejected(
        bytes32 indexed market,
        uint8 indexed strategy,
        uint256 requested,
        uint256 limit,
        uint256 filled,
        uint256 open,
        uint256 timestamp
    );
    event LimitApplied(
        bytes32 indexed market, uint256 maxLong, uint256 nonce, uint256 originTimestamp, uint256 timestamp
    );
    event FillApplied(
        uint256 indexed orderId, bytes32 indexed market, uint256 filledTotal, uint256 originTimestamp, uint256 timestamp
    );
    event Released(
        uint256 indexed orderId, bytes32 indexed market, uint256 releasedQty, uint8 reason, uint256 timestamp
    );
    event Paused(bool paused);
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error NotOperator();
    error UnknownOrder();
    error ZeroQty();
    error ZeroAddress();
    error Reentrant();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator && msg.sender != owner) revert NotOperator();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrant();
        _locked = 2;
        _;
        _locked = 1;
    }

    /// @param callbackProxy_ Reactive callback proxy on this chain (Unichain Sepolia).
    /// @param callbackSender_ ExposureReactive address on Lasna (predicted before deploy).
    constructor(IPayable callbackProxy_, address callbackSender_, IDemoVenue venue_, address operator_)
        payable
        AbstractCallback(callbackProxy_, callbackSender_)
    {
        owner = msg.sender;
        venue = venue_;
        operator = operator_;
    }

    // ------------------------------------------------------------------
    // Strategy entry points (called by the reTrade runner)
    // ------------------------------------------------------------------

    /// @notice Reserve room under the shared limit and place the bid on the venue.
    ///         Never reverts for lack of room: it trims or rejects and emits an event,
    ///         so the "why was my slice cut?" page can answer from on-chain history.
    function placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty)
        external
        onlyOperator
        nonReentrant
        returns (uint256 orderId, uint256 accepted)
    {
        if (qty == 0) revert ZeroQty();
        Book storage b = books[market];
        if (paused) {
            emit Rejected(market, strategy, qty, b.limit, b.filled, b.open, block.timestamp);
            return (0, 0);
        }
        uint256 used = b.filled + b.open;
        uint256 room = b.limit > used ? b.limit - used : 0;
        accepted = qty > room ? room : qty;

        if (accepted == 0) {
            emit Rejected(market, strategy, qty, b.limit, b.filled, b.open, block.timestamp);
            return (0, 0);
        }

        b.open += accepted;
        orderId = venue.placeBid(market, price, accepted);
        reservations[orderId] =
            Reservation({market: market, strategy: strategy, reserved: accepted, filledSeen: 0, live: true});
        _orderIds[market].push(orderId);
        _linkLive(market, orderId);

        emit Reserved(market, strategy, orderId, qty, accepted, room - accepted, block.timestamp);
    }

    /// @notice Strategy cancels its own bid. Settles from the venue's return value in the same tx.
    function cancelBid(uint256 orderId) external onlyOperator nonReentrant {
        if (reservations[orderId].reserved == 0) revert UnknownOrder();
        _cancelOnVenue(orderId, REASON_OPERATOR);
    }

    // ------------------------------------------------------------------
    // Reactive callbacks (delivered by the callback proxy)
    // The first argument is overwritten by the proxy with the reactive contract's address.
    // Callbacks never revert on stale or unknown input: a revert is still billed.
    // ------------------------------------------------------------------

    function onLimitSet(address reactive_, bytes32 market, uint256 maxLong, uint256 nonce, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
        nonReentrant
    {
        Book storage b = books[market];
        if (nonce <= b.limitNonce) return; // stale or duplicate
        b.limit = maxLong;
        b.limitNonce = nonce;
        emit LimitApplied(market, maxLong, nonce, originTimestamp, block.timestamp);
        _enforce(market);
    }

    function onFill(address reactive_, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
        nonReentrant
    {
        Reservation storage r = reservations[orderId];
        if (r.reserved == 0) return; // not our order
        if (_settle(orderId, filledTotal)) {
            emit FillApplied(orderId, r.market, r.filledSeen, originTimestamp, block.timestamp);
        }
    }

    function onCancel(address reactive_, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
        nonReentrant
    {
        Reservation storage r = reservations[orderId];
        if (r.reserved == 0) return; // not our order
        if (_settle(orderId, filledTotal)) {
            emit FillApplied(orderId, r.market, r.filledSeen, originTimestamp, block.timestamp);
        }
        if (r.live) _release(orderId, REASON_VENUE);
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function setOperator(address operator_) external onlyOwner {
        if (operator_ == address(0)) revert ZeroAddress();
        operator = operator_;
    }

    /// @notice Local kill-switch independent of Reactive. While paused, placeBid always emits Rejected;
    ///         Reactive callbacks and cancels continue to settle normally.
    function pause() external onlyOwner {
        paused = true;
        emit Paused(true);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Paused(false);
    }

    /// @notice Withdraws unused callback ETH balance back to an owner-specified address.
    function withdraw(address payable to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
        emit Withdrawn(to, amount);
    }

    /// @notice Continues cancelling bids while filled + open is above the limit.
    ///         Permissionless: it can only cancel when the book is over its limit.
    function enforce(bytes32 market) external nonReentrant {
        _enforce(market);
    }

    /// @notice Settles callback debt from this contract's balance. Callbacks are billed
    ///         to this contract in the destination chain's native token.
    function coverDebt() external {
        _coverDebt();
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function remaining(bytes32 market) external view returns (uint256) {
        Book storage b = books[market];
        uint256 used = b.filled + b.open;
        return b.limit > used ? b.limit - used : 0;
    }

    function orderCount(bytes32 market) external view returns (uint256) {
        return _orderIds[market].length;
    }

    function orderIdAt(bytes32 market, uint256 index) external view returns (uint256) {
        return _orderIds[market][index];
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /// @dev Moves newly seen fills from open to filled. Idempotent: uses the cumulative
    ///      total, so duplicates and out-of-order deliveries are no-ops.
    function _settle(uint256 orderId, uint256 filledTotal) internal returns (bool changed) {
        Reservation storage r = reservations[orderId];
        if (filledTotal > r.reserved) filledTotal = r.reserved;
        if (filledTotal <= r.filledSeen) return false;

        uint256 delta = filledTotal - r.filledSeen;
        r.filledSeen = filledTotal;
        if (r.live) {
            Book storage b = books[r.market];
            b.open -= delta;
            b.filled += delta;
            if (r.filledSeen == r.reserved) {
                r.live = false;
                _unlinkLive(r.market, orderId);
            }
        }
        return true;
    }

    /// @dev Frees the unfilled remainder of a live reservation.
    function _release(uint256 orderId, uint8 reason) internal {
        Reservation storage r = reservations[orderId];
        uint256 releasedQty = r.reserved - r.filledSeen;
        r.live = false;
        _unlinkLive(r.market, orderId);
        books[r.market].open -= releasedQty;
        emit Released(orderId, r.market, releasedQty, reason, block.timestamp);
    }

    function _cancelOnVenue(uint256 orderId, uint8 reason) internal {
        Reservation storage r = reservations[orderId];
        if (!r.live) return;
        uint256 filledTotal = venue.cancel(orderId);
        if (_settle(orderId, filledTotal)) {
            emit FillApplied(orderId, r.market, r.filledSeen, block.timestamp, block.timestamp);
        }
        if (r.live) _release(orderId, reason);
    }

    function _linkLive(bytes32 market, uint256 orderId) internal {
        uint256 tail = _liveTail[market];
        if (tail != 0) {
            _nextLive[tail] = orderId;
            _prevLive[orderId] = tail;
        }
        _liveTail[market] = orderId;
    }

    function _unlinkLive(bytes32 market, uint256 orderId) internal {
        uint256 prev = _prevLive[orderId];
        uint256 next = _nextLive[orderId];
        if (prev != 0) _nextLive[prev] = next;
        if (next != 0) {
            _prevLive[next] = prev;
        } else if (_liveTail[market] == orderId) {
            _liveTail[market] = prev;
        }
        delete _prevLive[orderId];
        delete _nextLive[orderId];
    }

    /// @dev Cancels the newest live bids until filled + open <= limit. Filled size is never sold.
    function _enforce(bytes32 market) internal {
        Book storage b = books[market];
        uint256 cancelled;
        while (b.filled + b.open > b.limit && cancelled < MAX_ENFORCE_CANCELS) {
            uint256 id = _liveTail[market];
            if (id == 0) break;
            _cancelOnVenue(id, REASON_LIMIT_LOWERED);
            unchecked {
                ++cancelled;
            }
        }
    }
}
