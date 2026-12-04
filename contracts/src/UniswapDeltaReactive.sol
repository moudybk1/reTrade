// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";

/// @title UniswapDeltaReactive (Reactive Lasna)
/// @notice Subscribes directly to canonical Uniswap v4 PoolManager `Swap` events on
///         Unichain Sepolia (1s blocks) or Base Sepolia (200ms Denim blocks) and dispatches
///         sub-2-second rebalance callbacks to DeltaNeutralVault on Unichain Sepolia.
///         Maintains persistent per-pool tick state so sub-threshold noise swaps never waste
///         callback gas.
/// @dev Canonical Uniswap v4 IPoolManager event:
///      event Swap(
///          PoolId indexed id,
///          address indexed sender,
///          int128 amount0,
///          int128 amount1,
///          uint160 sqrtPriceX96,
///          uint128 liquidity,
///          int24 tick,
///          uint24 fee
///      );
contract UniswapDeltaReactive is AbstractReactive {
    uint256 public constant UNISWAP_V4_SWAP_TOPIC_0 =
        uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));

    uint64 internal constant REBALANCE_CALLBACK_GAS = 450_000;

    address public immutable owner;
    uint256 public immutable poolChainId;
    address public immutable poolManager;
    uint256 public immutable vaultChainId;
    address public immutable vault;
    bytes32 public immutable watchedPoolId;
    int24 public immutable minTickDelta;

    bool public hasLastTick;
    int24 public lastForwardedTick;
    uint256 public reactions;
    uint256 public callbacksRequested;

    event DeltaSignalForwarded(
        bytes32 indexed poolId,
        int24 prevTick,
        int24 newTick,
        uint160 sqrtPriceX96,
        uint256 originChainId,
        uint256 originTxHash
    );
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error ZeroAddress();
    error InvalidThreshold();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param poolChainId_ Origin chain hosting Uniswap v4 PoolManager (1301 Unichain or 84532 Base).
    /// @param poolManager_ Official Uniswap v4 PoolManager address on `poolChainId_`.
    /// @param vaultChainId_ Destination chain hosting DeltaNeutralVault (1301 Unichain Sepolia).
    /// @param vault_ DeltaNeutralVault address on `vaultChainId_`.
    /// @param watchedPoolId_ Specific Uniswap v4 PoolId to hedge (topic1 filter).
    /// @param minTickDelta_ Minimum tick movement before triggering a Reactive callback (e.g. 10 ticks).
    constructor(
        uint256 poolChainId_,
        address poolManager_,
        uint256 vaultChainId_,
        address vault_,
        bytes32 watchedPoolId_,
        int24 minTickDelta_
    ) payable {
        if (poolManager_ == address(0) || vault_ == address(0)) revert ZeroAddress();
        if (minTickDelta_ < 0) revert InvalidThreshold();

        owner = msg.sender;
        poolChainId = poolChainId_;
        poolManager = poolManager_;
        vaultChainId = vaultChainId_;
        vault = vault_;
        watchedPoolId = watchedPoolId_;
        minTickDelta = minTickDelta_;

        // Subscribe to Uniswap v4 PoolManager.Swap filtered by PoolId (topic1).
        SYSTEM.subscribe(
            poolChainId_,
            poolManager_,
            UNISWAP_V4_SWAP_TOPIC_0,
            uint256(watchedPoolId_),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
    }

    /// @inheritdoc IReactive
    /// @dev Never reverts on unrelated or noisy swaps so Reactive gas is never wasted.
    function react(LogRecord memory log_) external onlySystem {
        reactions += 1;

        if (
            log_.chainId != poolChainId || log_.contractAddress != poolManager
                || log_.topic0 != UNISWAP_V4_SWAP_TOPIC_0 || bytes32(log_.topic1) != watchedPoolId
        ) {
            return;
        }

        (,, uint160 sqrtPriceX96, uint128 liquidity, int24 tick,) =
            abi.decode(log_.data, (int128, int128, uint160, uint128, int24, uint24));

        int24 prev = lastForwardedTick;
        if (hasLastTick) {
            int256 diff = int256(tick) - int256(prev);
            int256 absDiff = diff >= 0 ? diff : -diff;
            if (absDiff < int256(minTickDelta)) return;
        }

        hasLastTick = true;
        lastForwardedTick = tick;
        callbacksRequested += 1;

        emit DeltaSignalForwarded(watchedPoolId, prev, tick, sqrtPriceX96, log_.chainId, log_.txHash);

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: vaultChainId,
                recipient: vault,
                gasLimit: REBALANCE_CALLBACK_GAS,
                payload: abi.encodeWithSignature(
                    "onUniswapSwap(address,bytes32,int24,uint160,uint128,uint256)",
                    address(0), // overwritten by Reactive callback proxy with this contract's address
                    watchedPoolId,
                    tick,
                    sqrtPriceX96,
                    liquidity,
                    block.timestamp
                )
            })
        );
    }

    function coverDebt() external {
        _coverDebt();
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
        emit Withdrawn(to, amount);
    }
}
