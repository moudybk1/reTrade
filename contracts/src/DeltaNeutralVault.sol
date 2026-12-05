// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";

/// @title DeltaNeutralVault (Unichain Sepolia, destination)
/// @notice Keeps a Uniswap v4 concentrated-liquidity LP position delta neutral with a perp short.
///         - LP delta is the position's base-token inventory, computed exactly from the pool's
///           sqrtPriceX96 (Uniswap v3/v4 concentrated-liquidity math). Reactive delivers the price
///           on every meaningful PoolManager.Swap.
///         - Target short hedge = LP delta - targetDelta (0 = delta neutral). The hedge is moved only
///           when |net delta - targetDelta| crosses the drift band, so noise costs no hedge trades.
///         - The hedge is a short: it only ever reduces long exposure, so it is not limited by
///           ExposureGuard's long cap (cutting the hedge would leave the LP unhedged).
///         - Records the target short and each hedge trade (DeltaRebalanced: prevHedge -> newHedge);
///           the perp executor follows it. The vault itself places no orders.
/// @dev Base amounts are base-token units (18-decimal fixed point by convention). Prices are the
///      pool's sqrtPriceX96 with the base asset as token0, so the range bounds and the swap prices
///      share one convention. Built against reactive-lib-omni v0.1.0.
contract DeltaNeutralVault is AbstractCallback {
    struct Position {
        bytes32 poolId;
        uint256 liquidityUnits; // base inventory at or below the lower bound (the LP is all base there)
        uint160 sqrtPriceLowerX96;
        uint160 sqrtPriceUpperX96;
        uint160 lastSqrtPriceX96;
        int24 lastTick;
        uint256 spotDelta; // LP base inventory at the last price
        uint256 shortHedge; // target perp short
        int256 targetDelta; // 0 = delta neutral
        uint16 driftThresholdBps; // rebalance when |net - target| / liquidityUnits reaches this
        uint256 rebalanceCount;
        uint256 lastRebalanceAt;
        uint256 totalDriftAbsorbed;
        bool active;
    }

    address public immutable owner;
    bool public paused;
    uint256 private _locked = 1;

    /// market (keccak256("BTC-PERP")) => LP position and its hedge
    mapping(bytes32 => Position) internal _positions;
    /// Uniswap v4 PoolId => market
    mapping(bytes32 => bytes32) public poolToMarket;

    event PoolConfigured(
        bytes32 indexed market,
        bytes32 indexed poolId,
        uint256 liquidityUnits,
        uint160 sqrtPriceLowerX96,
        uint160 sqrtPriceUpperX96,
        uint256 initialSpotDelta,
        uint256 initialHedge
    );

    event DeltaRebalanced(
        bytes32 indexed market,
        bytes32 indexed poolId,
        int24 tick,
        uint256 spotDelta,
        uint256 prevHedge,
        uint256 newHedge,
        uint256 originTimestamp,
        uint256 timestamp
    );

    event SwapObservedWithinBand(
        bytes32 indexed market,
        bytes32 indexed poolId,
        int24 tick,
        int256 netDelta,
        uint256 driftBps,
        uint256 timestamp
    );

    event TargetDeltaUpdated(bytes32 indexed market, int256 targetDelta);
    event Paused(bool paused);
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error InvalidRange();
    error ZeroLiquidity();
    error ZeroAddress();
    error InactiveMarket();
    error Reentrant();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrant();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(IPayable callbackProxy_, address callbackSender_)
        payable
        AbstractCallback(callbackProxy_, callbackSender_)
    {
        owner = msg.sender;
    }

    /// @notice Registers (or replaces) the LP position for `market` and opens the matching short hedge.
    /// @param liquidityUnits Base inventory of the position at or below the lower bound.
    /// @param sqrtPriceX96 Current pool price; `tick` is informational (reported in events).
    function configurePool(
        bytes32 market,
        bytes32 poolId,
        uint256 liquidityUnits,
        uint160 sqrtPriceLowerX96,
        uint160 sqrtPriceUpperX96,
        uint160 sqrtPriceX96,
        int24 tick,
        uint16 driftThresholdBps
    ) external onlyOwner {
        if (sqrtPriceLowerX96 == 0 || sqrtPriceLowerX96 >= sqrtPriceUpperX96 || sqrtPriceX96 == 0) {
            revert InvalidRange();
        }
        if (liquidityUnits == 0) revert ZeroLiquidity();

        Position storage p = _positions[market];
        // A market moved to another pool must stop following the old one.
        if (p.active && p.poolId != poolId) delete poolToMarket[p.poolId];

        uint256 spot = computeSpotDelta(liquidityUnits, sqrtPriceLowerX96, sqrtPriceUpperX96, sqrtPriceX96);
        p.poolId = poolId;
        p.liquidityUnits = liquidityUnits;
        p.sqrtPriceLowerX96 = sqrtPriceLowerX96;
        p.sqrtPriceUpperX96 = sqrtPriceUpperX96;
        p.lastSqrtPriceX96 = sqrtPriceX96;
        p.lastTick = tick;
        p.spotDelta = spot;
        p.shortHedge = spot; // targetDelta resets to 0: fully hedged from the start
        p.targetDelta = 0;
        p.driftThresholdBps = driftThresholdBps;
        p.rebalanceCount = 0;
        p.lastRebalanceAt = block.timestamp;
        p.totalDriftAbsorbed = 0;
        p.active = true;
        poolToMarket[poolId] = market;

        emit PoolConfigured(market, poolId, liquidityUnits, sqrtPriceLowerX96, sqrtPriceUpperX96, spot, spot);
    }

    /// @notice Reactive callback invoked by the callback proxy after UniswapDeltaReactive
    ///         sees a Uniswap v4 PoolManager.Swap on the watched pool.
    ///         Never reverts on unknown pools or while paused, so callbacks are never wasted.
    function onUniswapSwap(
        address reactive_,
        bytes32 poolId,
        int24 newTick,
        uint160 sqrtPriceX96,
        uint128, /* liquidity */
        uint256 originTimestamp
    ) external onlyServiceProvider onlyCallbackSender(reactive_) nonReentrant {
        bytes32 market = poolToMarket[poolId];
        Position storage p = _positions[market];
        if (!p.active || paused || sqrtPriceX96 == 0) return;

        _applyPrice(market, p, newTick, sqrtPriceX96, originTimestamp);
    }

    /// @notice Owner fallback: sync the price (and rebalance if the band is crossed) without a swap.
    function manualRebalance(bytes32 market, int24 tick, uint160 sqrtPriceX96) external onlyOwner nonReentrant {
        Position storage p = _positions[market];
        if (!p.active) revert InactiveMarket();
        if (sqrtPriceX96 == 0) revert InvalidRange();
        _applyPrice(market, p, tick, sqrtPriceX96, block.timestamp);
    }

    /// @notice Non-zero target keeps a deliberate residual long (positive) or short (negative) delta.
    ///         Applied at the next swap or manualRebalance.
    function setTargetDelta(bytes32 market, int256 targetDelta_) external onlyOwner {
        Position storage p = _positions[market];
        if (!p.active) revert InactiveMarket();
        p.targetDelta = targetDelta_;
        emit TargetDeltaUpdated(market, targetDelta_);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(true);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Paused(false);
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
        emit Withdrawn(to, amount);
    }

    function coverDebt() external {
        _coverDebt();
    }

    // ------------------------------------------------------------------
    // Views & concentrated-liquidity math
    // ------------------------------------------------------------------

    /// @notice Base inventory of a concentrated LP position at price sqrtP (Uniswap v3/v4):
    ///         x(P) = L * (1/sqrtP - 1/sqrtPb), and with xMax = x(Pa):
    ///         x(P) = xMax * sqrtPa * (sqrtPb - sqrtP) / (sqrtP * (sqrtPb - sqrtPa)).
    ///         At or below the range it holds only base (xMax); at or above, none.
    /// @dev Overflow-safe for liquidityUnits < 2^96.
    function computeSpotDelta(
        uint256 liquidityUnits,
        uint160 sqrtPriceLowerX96,
        uint160 sqrtPriceUpperX96,
        uint160 sqrtPriceX96
    ) public pure returns (uint256) {
        if (sqrtPriceX96 <= sqrtPriceLowerX96) return liquidityUnits;
        if (sqrtPriceX96 >= sqrtPriceUpperX96) return 0;
        uint256 share = liquidityUnits * (sqrtPriceUpperX96 - sqrtPriceX96) / (sqrtPriceUpperX96 - sqrtPriceLowerX96);
        return share * sqrtPriceLowerX96 / sqrtPriceX96;
    }

    function positionOf(bytes32 market) external view returns (Position memory) {
        return _positions[market];
    }

    function netDeltaOf(bytes32 market)
        external
        view
        returns (int256 netDelta, uint256 driftBps, bool needsRebalance)
    {
        Position storage p = _positions[market];
        if (!p.active) return (0, 0, false);
        netDelta = int256(p.spotDelta) - int256(p.shortHedge);
        driftBps = _driftBps(p, netDelta);
        needsRebalance = driftBps >= p.driftThresholdBps;
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    function _applyPrice(bytes32 market, Position storage p, int24 tick, uint160 sqrtPriceX96, uint256 originTimestamp)
        internal
    {
        p.lastTick = tick;
        p.lastSqrtPriceX96 = sqrtPriceX96;
        uint256 newSpot = computeSpotDelta(p.liquidityUnits, p.sqrtPriceLowerX96, p.sqrtPriceUpperX96, sqrtPriceX96);
        p.spotDelta = newSpot;

        int256 net = int256(newSpot) - int256(p.shortHedge);
        uint256 driftBps = _driftBps(p, net);
        if (driftBps < p.driftThresholdBps) {
            emit SwapObservedWithinBand(market, p.poolId, tick, net, driftBps, block.timestamp);
            return;
        }

        uint256 prevHedge = p.shortHedge;
        int256 desired = int256(newSpot) - p.targetDelta;
        uint256 nextHedge = desired > 0 ? uint256(desired) : 0; // the vault only ever holds a short
        p.shortHedge = nextHedge;
        p.rebalanceCount += 1;
        p.lastRebalanceAt = block.timestamp;
        p.totalDriftAbsorbed += nextHedge > prevHedge ? nextHedge - prevHedge : prevHedge - nextHedge;

        emit DeltaRebalanced(market, p.poolId, tick, newSpot, prevHedge, nextHedge, originTimestamp, block.timestamp);
    }

    /// @dev |net - target| in basis points of the position's full base inventory.
    function _driftBps(Position storage p, int256 net) internal view returns (uint256) {
        int256 diff = net - p.targetDelta;
        uint256 absDiff = diff >= 0 ? uint256(diff) : uint256(-diff);
        return absDiff * 10_000 / p.liquidityUnits;
    }
}
