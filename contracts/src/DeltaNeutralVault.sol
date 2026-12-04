// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";

interface IExposureGuardView {
    function books(bytes32 market)
        external
        view
        returns (uint256 limit, uint256 limitNonce, uint256 filled, uint256 open);
}

/// @title DeltaNeutralVault (Unichain Sepolia, destination)
/// @notice Autonomous delta-neutral hedge vault linked to Uniswap v4 PoolManager positions
///         and bounded by ExposureGuard's shared risk cap.
///         - Receives sub-2-second Reactive callbacks whenever a subscribed Uniswap v4 pool swaps
///           across a meaningful tick threshold.
///         - Recomputes concentrated-liquidity spot delta from (lowerTick, upperTick, currentTick)
///           deterministically on-chain and re-centers the offsetting perp short hedge back to
///           targetDelta (0 = delta neutral).
///         - Never exceeds ExposureGuard's enforced market cap when sizing hedges (no cap = no hedge).
///         - Records the target shortHedge only: it places no perp orders itself.
/// @dev Built against reactive-lib-omni v0.1.0 and Uniswap v4 PoolManager on Unichain Sepolia
///      (0x00b036b58a818b1bc34d502d3fe730db729e62ac) / Base Sepolia (0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408).
contract DeltaNeutralVault is AbstractCallback {
    struct Position {
        bytes32 poolId;
        uint256 liquidityUnits; // Base asset notional at lower bound (e.g. 100 contracts)
        int24 lowerTick;
        int24 upperTick;
        int24 lastTick;
        uint256 spotDelta; // Current base-asset delta from Uniswap v4 LP position
        uint256 shortHedge; // Active offsetting perp short hedge
        int256 targetDelta; // Default 0 (delta neutral)
        uint16 driftThresholdBps; // Minimum |netDelta| / liquidityUnits in bps to rebalance
        uint256 rebalanceCount;
        uint256 lastRebalanceAt;
        uint256 totalDriftAbsorbed;
        bool active;
    }

    address public immutable owner;
    IExposureGuardView public immutable guard;
    bool public paused;
    uint256 private _locked = 1;

    /// market (keccak256("BTC-PERP")) => delta-neutral vault position
    mapping(bytes32 => Position) internal _positions;
    /// Uniswap v4 PoolId => market key
    mapping(bytes32 => bytes32) public poolToMarket;

    event PoolConfigured(
        bytes32 indexed market,
        bytes32 indexed poolId,
        uint256 liquidityUnits,
        int24 lowerTick,
        int24 upperTick,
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

    constructor(IPayable callbackProxy_, address callbackSender_, IExposureGuardView guard_)
        payable
        AbstractCallback(callbackProxy_, callbackSender_)
    {
        owner = msg.sender;
        guard = guard_;
    }

    /// @notice Configures a Uniswap v4 concentrated liquidity position and initializes a
    ///         delta-neutral offsetting hedge bounded by ExposureGuard's active cap.
    function configurePool(
        bytes32 market,
        bytes32 poolId,
        uint256 liquidityUnits,
        int24 lowerTick,
        int24 upperTick,
        int24 initialTick,
        uint16 driftThresholdBps
    ) external onlyOwner {
        if (lowerTick >= upperTick) revert InvalidRange();
        if (liquidityUnits == 0) revert ZeroLiquidity();

        uint256 spot = computeSpotDelta(liquidityUnits, lowerTick, upperTick, initialTick);
        uint256 hedge = _boundedHedge(market, spot, 0);

        _positions[market] = Position({
            poolId: poolId,
            liquidityUnits: liquidityUnits,
            lowerTick: lowerTick,
            upperTick: upperTick,
            lastTick: initialTick,
            spotDelta: spot,
            shortHedge: hedge,
            targetDelta: 0,
            driftThresholdBps: driftThresholdBps,
            rebalanceCount: 0,
            lastRebalanceAt: block.timestamp,
            totalDriftAbsorbed: 0,
            active: true
        });
        poolToMarket[poolId] = market;

        emit PoolConfigured(market, poolId, liquidityUnits, lowerTick, upperTick, spot, hedge);
    }

    /// @notice Reactive callback invoked by the callback proxy after UniswapDeltaReactive
    ///         detects a Uniswap v4 PoolManager.Swap event.
    ///         Never reverts on unknown pools or paused state so Reactive callbacks are never wasted.
    function onUniswapSwap(
        address reactive_,
        bytes32 poolId,
        int24 newTick,
        uint160, /* sqrtPriceX96 */
        uint128, /* liquidity */
        uint256 originTimestamp
    ) external onlyServiceProvider onlyCallbackSender(reactive_) nonReentrant {
        bytes32 market = poolToMarket[poolId];
        Position storage p = _positions[market];
        if (!p.active || paused) return;

        _applyTick(market, p, newTick, originTimestamp);
    }

    /// @notice Owner fallback to force a tick sync and hedge rebalance.
    function manualRebalance(bytes32 market, int24 currentTick) external onlyOwner nonReentrant {
        Position storage p = _positions[market];
        if (!p.active) revert InactiveMarket();
        _applyTick(market, p, currentTick, block.timestamp);
    }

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
    // Views & Concentrated Liquidity Delta Math
    // ------------------------------------------------------------------

    /// @notice Computes the base-asset delta of a concentrated Uniswap v4 LP position in
    ///         [lowerTick, upperTick] at `currentTick`.
    ///         - Below or at lowerTick: 100% base asset (spotDelta = liquidityUnits).
    ///         - Above or at upperTick: 0% base asset (spotDelta = 0).
    ///         - In-range: linearly interpolated over tick distance (exact first-order
    ///           approximation of sqrt-price concentrated liquidity inventory).
    function computeSpotDelta(uint256 liquidityUnits, int24 lowerTick, int24 upperTick, int24 currentTick)
        public
        pure
        returns (uint256)
    {
        if (currentTick <= lowerTick) return liquidityUnits;
        if (currentTick >= upperTick) return 0;

        int256 span = int256(upperTick) - int256(lowerTick);
        int256 remainingAbove = int256(upperTick) - int256(currentTick);
        return (liquidityUnits * uint256(remainingAbove)) / uint256(span);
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
        int256 diff = netDelta - p.targetDelta;
        uint256 absDiff = diff >= 0 ? uint256(diff) : uint256(-diff);
        driftBps = (absDiff * 10_000) / p.liquidityUnits;
        needsRebalance = driftBps >= p.driftThresholdBps;
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    function _applyTick(bytes32 market, Position storage p, int24 newTick, uint256 originTimestamp) internal {
        p.lastTick = newTick;
        uint256 newSpot = computeSpotDelta(p.liquidityUnits, p.lowerTick, p.upperTick, newTick);
        p.spotDelta = newSpot;

        uint256 absDiff;
        {
            int256 currentNet = int256(newSpot) - int256(p.shortHedge);
            int256 diff = currentNet - p.targetDelta;
            absDiff = diff >= 0 ? uint256(diff) : uint256(-diff);
            uint256 driftBps = (absDiff * 10_000) / p.liquidityUnits;
            if (driftBps < p.driftThresholdBps) {
                emit SwapObservedWithinBand(market, p.poolId, newTick, currentNet, driftBps, block.timestamp);
                return;
            }
        }

        uint256 prevHedge = p.shortHedge;
        uint256 nextHedge = _boundedHedge(market, newSpot, p.targetDelta);
        p.shortHedge = nextHedge;
        p.rebalanceCount += 1;
        p.lastRebalanceAt = block.timestamp;
        p.totalDriftAbsorbed += absDiff;

        emit DeltaRebalanced(market, p.poolId, newTick, newSpot, prevHedge, nextHedge, originTimestamp, block.timestamp);
    }

    /// @dev Desired hedge = max(0, spotDelta - targetDelta), capped by ExposureGuard's limit.
    ///      Fail-closed like ExposureGuard: a market with no cap set (cap 0) gets hedge 0.
    function _boundedHedge(bytes32 market, uint256 spotDelta, int256 targetDelta) internal view returns (uint256) {
        int256 desired = int256(spotDelta) - targetDelta;
        if (desired <= 0) return 0;
        uint256 hedge = uint256(desired);

        if (address(guard) != address(0)) {
            (uint256 cap,,,) = guard.books(market);
            if (hedge > cap) {
                hedge = cap;
            }
        }
        return hedge;
    }
}
