// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title DemoVenue (Unichain Sepolia)
/// @notice Minimal bid book standing in for a third-party perp venue. It knows nothing
///         about ExposureGuard: it only records orders and emits events, the way a real
///         venue would. Fills come from a demo taker script calling fill().
contract DemoVenue {
    struct Order {
        address maker;
        bytes32 market;
        uint256 price;
        uint256 qty;
        uint256 filled;
        bool open;
    }

    uint256 public nextOrderId = 1;
    mapping(uint256 => Order) public orders;

    event OrderPlaced(
        uint256 indexed orderId,
        address indexed maker,
        bytes32 indexed market,
        uint256 price,
        uint256 qty,
        uint256 timestamp
    );

    /// @dev topic1 = orderId, topic2 = maker. data = (fillQty, filledTotal, timestamp).
    ///      filledTotal is cumulative so consumers stay correct under duplicates or reordering.
    event OrderFilled(
        uint256 indexed orderId,
        address indexed maker,
        uint256 fillQty,
        uint256 filledTotal,
        uint256 timestamp
    );

    /// @dev topic1 = orderId, topic2 = maker. data = (filledTotal, timestamp).
    event OrderCancelled(
        uint256 indexed orderId,
        address indexed maker,
        uint256 filledTotal,
        uint256 timestamp
    );

    address public immutable admin;

    error NotMaker();
    error NotAdmin();
    error NotOpen();
    error ZeroQty();

    constructor() {
        admin = msg.sender;
    }

    function placeBid(bytes32 market, uint256 price, uint256 qty) external returns (uint256 orderId) {
        if (qty == 0) revert ZeroQty();
        orderId = nextOrderId++;
        orders[orderId] = Order({maker: msg.sender, market: market, price: price, qty: qty, filled: 0, open: true});
        emit OrderPlaced(orderId, msg.sender, market, price, qty, block.timestamp);
    }

    /// @notice Demo taker: fills up to `qty` of an open bid. Anyone can call it.
    function fill(uint256 orderId, uint256 qty) external returns (uint256 filledTotal) {
        Order storage o = orders[orderId];
        if (!o.open) revert NotOpen();
        if (qty == 0) revert ZeroQty();
        uint256 remaining = o.qty - o.filled;
        uint256 fillQty = qty > remaining ? remaining : qty;
        o.filled += fillQty;
        if (o.filled == o.qty) o.open = false;
        emit OrderFilled(orderId, o.maker, fillQty, o.filled, block.timestamp);
        return o.filled;
    }

    /// @notice Maker cancels the unfilled remainder. Idempotent: calling it on an order
    ///         that is already closed returns the final filled total and emits nothing.
    function cancel(uint256 orderId) external returns (uint256 filledTotal) {
        Order storage o = orders[orderId];
        if (o.maker != msg.sender) revert NotMaker();
        if (o.open) {
            o.open = false;
            emit OrderCancelled(orderId, msg.sender, o.filled, block.timestamp);
        }
        return o.filled;
    }

    /// @notice Venue-side cancel (stands in for expiry or a post-only reject on a real venue).
    ///         The maker is not involved, so the guard only learns about it from the event,
    ///         delivered by Reactive.
    function venueCancel(uint256 orderId) external {
        if (msg.sender != admin) revert NotAdmin();
        Order storage o = orders[orderId];
        if (!o.open) revert NotOpen();
        o.open = false;
        emit OrderCancelled(orderId, o.maker, o.filled, block.timestamp);
    }
}
