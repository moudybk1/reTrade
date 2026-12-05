// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Uniswap v4 types, declared locally (v4-core is not a dependency of this repo).
struct PoolKey {
    address currency0; // address(0) = native ETH
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManagerV4 {
    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function extsload(bytes32 slot) external view returns (bytes32);
}

/// @title DemoPoolSwapper (Unichain Sepolia, demo only)
/// @notice Creates a liquidity-free Uniswap v4 pool on the canonical PoolManager and moves its price
///         on request. A swap against zero liquidity walks the price to the limit and settles nothing,
///         yet PoolManager still emits the real Swap event with the new sqrtPriceX96. That gives the
///         delta-neutral demo a pool that only moves when asked, so Reactive is billed per move
///         instead of per market swap. Not a market: no liquidity, no tokens, owner-driven price.
contract DemoPoolSwapper {
    /// @dev v4-core StateLibrary: pools mapping slot in PoolManager; slot0 packs sqrtPriceX96 in its low 160 bits.
    bytes32 internal constant POOLS_SLOT = bytes32(uint256(6));
    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    IPoolManagerV4 public immutable poolManager;
    address public immutable owner;
    bytes32 public immutable poolId;
    PoolKey internal _key;

    event Moved(uint160 fromSqrtPriceX96, uint160 toSqrtPriceX96);

    error NotOwner();
    error NotPoolManager();
    error BadPrice();

    constructor(IPoolManagerV4 poolManager_, PoolKey memory key_, uint160 sqrtPriceX96) {
        owner = msg.sender;
        poolManager = poolManager_;
        _key = key_;
        poolId = keccak256(abi.encode(key_));
        poolManager_.initialize(key_, sqrtPriceX96);
    }

    function key() external view returns (PoolKey memory) {
        return _key;
    }

    function currentSqrtPriceX96() public view returns (uint160) {
        bytes32 slot0 = poolManager.extsload(keccak256(abi.encodePacked(poolId, POOLS_SLOT)));
        return uint160(uint256(slot0));
    }

    /// @notice Moves the pool price to `sqrtPriceX96` with one Swap event.
    function moveTo(uint160 sqrtPriceX96) external {
        if (msg.sender != owner) revert NotOwner();
        uint160 current = currentSqrtPriceX96();
        if (sqrtPriceX96 == current || sqrtPriceX96 <= MIN_SQRT_PRICE || sqrtPriceX96 >= MAX_SQRT_PRICE) revert BadPrice();
        poolManager.unlock(abi.encode(sqrtPriceX96, current));
        emit Moved(current, sqrtPriceX96);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (uint160 target, uint160 current) = abi.decode(data, (uint160, uint160));
        // Exact input of 1 wei: with no liquidity nothing is consumed, so the price runs to the limit
        // and the balance delta is zero (nothing to settle before the unlock ends).
        poolManager.swap(
            _key, SwapParams({zeroForOne: target < current, amountSpecified: -1, sqrtPriceLimitX96: target}), ""
        );
        return "";
    }
}
