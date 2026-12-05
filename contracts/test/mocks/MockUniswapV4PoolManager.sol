// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Emits the canonical Uniswap v4 PoolManager.Swap event (tests and local anvil only).
contract MockUniswapV4PoolManager {
    event Swap(
        bytes32 indexed id,
        address indexed sender,
        int128 amount0,
        int128 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick,
        uint24 fee
    );

    function emitSwap(bytes32 poolId, int24 tick, uint160 sqrtPriceX96, uint128 liquidity) external {
        emit Swap(poolId, msg.sender, -1e18, 2500e6, sqrtPriceX96, liquidity, tick, 3000);
    }
}
