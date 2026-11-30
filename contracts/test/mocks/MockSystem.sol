// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";

/// @title MockSystem (tests and local anvil only, never deployed to a real network)
/// @notice Stands in for both the Reactive system contract (0x8888...8888 on Lasna) and the
///         callback proxy on the destination chain. Storage-free on purpose so its runtime
///         code can be placed at 0x8888 with vm.etch / anvil_setCode.
/// @dev deliver() and deliverCallback() are permissionless: whoever plays "the network"
///      (the Foundry test, or runner/local.ts) calls them.
contract MockSystem {
    event Subscribed(address indexed subscriber, uint256 chainId, address contractAddress, uint256 topic0);
    event CallbackRequested(address indexed sender, uint256 chainId, address recipient, uint64 gasLimit, bytes payload);
    event CallbackDelivered(address indexed sender, address indexed recipient, bool ok);

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function subscribe(uint256 chainId, address contractAddress, uint256 topic0, uint256, uint256, uint256) external {
        emit Subscribed(msg.sender, chainId, contractAddress, topic0);
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        emit CallbackRequested(msg.sender, c.chainId, c.recipient, c.gasLimit, c.payload);
        // Same chain (Foundry tests): deliver right away. Other chain (local anvil): the relay does it.
        if (c.chainId == block.chainid) deliverCallback(msg.sender, c.recipient, c.gasLimit, c.payload);
    }

    /// @notice Plays the network handing an origin log to a reactive contract.
    function deliver(address reactive, IReactive.LogRecord calldata log_) external {
        IReactive(payable(reactive)).react(log_);
    }

    /// @notice Plays the callback proxy: overwrites the first argument with the reactive
    ///         contract's address, caps gas, and never bubbles up a revert.
    function deliverCallback(address sender, address recipient, uint64 gasLimit, bytes memory payload) public {
        assembly {
            mstore(add(payload, 36), sender)
        }
        (bool ok,) = recipient.call{gas: gasLimit}(payload);
        emit CallbackDelivered(sender, recipient, ok);
    }
}
