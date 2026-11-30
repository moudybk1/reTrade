// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title LimitRegistry (Base Sepolia, origin)
/// @notice A trader publishes one shared long limit per market. Every change emits
///         LimitSet, which ExposureReactive on Reactive Lasna subscribes to.
contract LimitRegistry {
    struct Limit {
        uint256 maxLong;
        uint256 nonce;
        uint256 updatedAt;
    }

    /// trader => market => limit
    mapping(address => mapping(bytes32 => Limit)) public limits;

    /// @dev topic1 = trader, topic2 = market. data = (maxLong, nonce, timestamp).
    ///      The timestamp travels in data because Reactive's LogRecord has no timestamp field.
    event LimitSet(
        address indexed trader,
        bytes32 indexed market,
        uint256 maxLong,
        uint256 nonce,
        uint256 timestamp
    );

    function setLimit(bytes32 market, uint256 maxLong) external {
        Limit storage l = limits[msg.sender][market];
        l.maxLong = maxLong;
        l.nonce += 1;
        l.updatedAt = block.timestamp;
        emit LimitSet(msg.sender, market, maxLong, l.nonce, block.timestamp);
    }
}
