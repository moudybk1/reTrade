// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {LimitRegistry} from "../src/LimitRegistry.sol";
import {DemoVenue} from "../src/DemoVenue.sol";
import {ExposureGuard, IDemoVenue} from "../src/ExposureGuard.sol";
import {ExposureReactive} from "../src/ExposureReactive.sol";
import {DeltaNeutralVault, IExposureGuardView} from "../src/DeltaNeutralVault.sol";
import {UniswapDeltaReactive} from "../src/UniswapDeltaReactive.sol";
import {MockSystem} from "./mocks/MockSystem.sol";

/// @notice Minimal canonical Uniswap v4 PoolManager emitter for Foundry testing.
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

contract DeltaNeutralTest is Test {
    address payable constant SYSTEM = payable(0x8888888888888888888888888888888888888888);
    uint256 constant BASE = 84532;
    bytes32 constant MARKET = keccak256("ETH-PERP");
    bytes32 constant POOL_ID = keccak256("UNI-V4-ETH-USDC-3000");

    int24 constant LOWER_TICK = -2000;
    int24 constant UPPER_TICK = 2000;
    int24 constant INITIAL_TICK = 0; // mid-range => 50% base asset (50 units)

    address trader = address(0x7EAD);
    address operator = address(0xA11CE);

    LimitRegistry registry;
    DemoVenue venue;
    ExposureGuard guard;
    ExposureReactive exposureReactive;
    MockUniswapV4PoolManager poolManager;
    DeltaNeutralVault vault;
    UniswapDeltaReactive deltaReactive;

    uint256 callbacks;
    uint256 failedCallbacks;

    function setUp() public {
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        registry = new LimitRegistry();
        venue = new DemoVenue();

        address predExp = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        guard = new ExposureGuard(IPayable(SYSTEM), predExp, IDemoVenue(address(venue)), operator);
        exposureReactive =
            new ExposureReactive(BASE, address(registry), block.chainid, address(venue), address(guard), trader);
        assertEq(address(exposureReactive), predExp);

        poolManager = new MockUniswapV4PoolManager();
        address predDelta = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        vault = new DeltaNeutralVault(IPayable(SYSTEM), predDelta, IExposureGuardView(address(guard)));
        deltaReactive =
            new UniswapDeltaReactive(block.chainid, address(poolManager), block.chainid, address(vault), POOL_ID, 25);
        assertEq(address(deltaReactive), predDelta);

        vm.warp(1_800_000_000);
        vm.recordLogs();

        // Set ExposureGuard cap on Base -> Unichain = 200 units
        vm.prank(trader);
        registry.setLimit(MARKET, 200);
        _relayAll();

        // Configure 100-unit Uniswap v4 concentrated LP position [-2000, +2000], initial tick 0 => 50 spotDelta, 50 shortHedge
        vault.configurePool(MARKET, POOL_ID, 100, LOWER_TICK, UPPER_TICK, INITIAL_TICK, 100); // 1% drift threshold
    }

    function _record(Vm.Log memory l) internal view returns (IReactive.LogRecord memory r) {
        r.chainId = l.emitter == address(registry) ? BASE : block.chainid;
        r.contractAddress = l.emitter;
        r.topic0 = uint256(l.topics[0]);
        if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
        if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
        if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
        r.opCode = 0xa0 + l.topics.length;
        r.txHash = uint256(keccak256(abi.encode(l.topics, l.data)));
    }

    function _relayAll() internal {
        while (true) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool any;
            for (uint256 i; i < logs.length; ++i) {
                Vm.Log memory l = logs[i];
                if (l.emitter == SYSTEM) {
                    if (l.topics[0] == MockSystem.CallbackRequested.selector) {
                        ++callbacks;
                    } else if (l.topics[0] == MockSystem.CallbackDelivered.selector) {
                        if (!abi.decode(l.data, (bool))) ++failedCallbacks;
                    }
                } else if (l.emitter == address(registry) || l.emitter == address(venue)) {
                    any = true;
                    MockSystem(SYSTEM).deliver(address(exposureReactive), _record(l));
                } else if (l.emitter == address(poolManager)) {
                    any = true;
                    MockSystem(SYSTEM).deliver(address(deltaReactive), _record(l));
                }
            }
            if (!any) return;
        }
    }

    function test_initialPositionIsDeltaNeutral() public view {
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertTrue(p.active);
        assertEq(p.liquidityUnits, 100);
        assertEq(p.spotDelta, 50);
        assertEq(p.shortHedge, 50);
        (int256 net, uint256 driftBps, bool needs) = vault.netDeltaOf(MARKET);
        assertEq(net, 0);
        assertEq(driftBps, 0);
        assertFalse(needs);
    }

    function test_uniswapV4SwapTriggersAutonomousRebalance() public {
        // Price drops to tick -1000 => LP absorbs more ETH (spotDelta = 75).
        // Reactive catches Uniswap v4 Swap and triggers onUniswapSwap -> shortHedge increases 50 -> 75.
        poolManager.emitSwap(POOL_ID, -1000, 1 << 96, 1e18);
        _relayAll();

        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, 75);
        assertEq(p.shortHedge, 75);
        assertEq(p.rebalanceCount, 1);
        assertEq(failedCallbacks, 0);

        (int256 net, uint256 driftBps, bool needs) = vault.netDeltaOf(MARKET);
        assertEq(net, 0);
        assertEq(driftBps, 0);
        assertFalse(needs);

        // Price rallies to tick +1600 => LP sells into USDC (spotDelta = 10).
        // Reactive callback trims shortHedge 75 -> 10 to preserve delta neutrality.
        poolManager.emitSwap(POOL_ID, 1600, 1 << 96, 1e18);
        _relayAll();

        p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, 10);
        assertEq(p.shortHedge, 10);
        assertEq(p.rebalanceCount, 2);
    }

    function test_noiseTicksFilteredAtReactiveLayer() public {
        uint256 beforeCb = callbacks;
        // First swap establishes baseline tick = 0
        poolManager.emitSwap(POOL_ID, 0, 1 << 96, 1e18);
        _relayAll();
        uint256 afterFirst = callbacks;
        assertEq(afterFirst, beforeCb + 1);

        // Noise swap of +10 ticks (< minTickDelta 25) is dropped by UniswapDeltaReactive with zero callback gas!
        poolManager.emitSwap(POOL_ID, 10, 1 << 96, 1e18);
        _relayAll();
        assertEq(callbacks, afterFirst);

        // Foreign pool swap is ignored completely
        poolManager.emitSwap(keccak256("OTHER-POOL"), -1500, 1 << 96, 1e18);
        _relayAll();
        assertEq(callbacks, afterFirst);
    }

    function test_hedgeIsBoundedByExposureGuardCap() public {
        // Lower shared cap on Base -> Unichain to 60 units
        vm.prank(trader);
        registry.setLimit(MARKET, 60);
        _relayAll();

        // Price plunges below lowerTick (-2500) => LP spotDelta = 100, but guard cap = 60 => hedge capped at 60!
        poolManager.emitSwap(POOL_ID, -2500, 1 << 96, 1e18);
        _relayAll();

        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, 100);
        assertEq(p.shortHedge, 60);
    }

    function test_zeroCapMeansZeroHedge() public {
        // Fail-closed like ExposureGuard: cap 0 on Base -> Unichain means no hedge at all.
        vm.prank(trader);
        registry.setLimit(MARKET, 0);
        _relayAll();

        poolManager.emitSwap(POOL_ID, -2500, 1 << 96, 1e18);
        _relayAll();

        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, 100);
        assertEq(p.shortHedge, 0);
        assertEq(failedCallbacks, 0);

        // A market that never had a cap set also starts with hedge 0.
        bytes32 btc = keccak256("BTC-PERP");
        vault.configurePool(btc, keccak256("UNI-V4-BTC-USDC-3000"), 100, LOWER_TICK, UPPER_TICK, INITIAL_TICK, 100);
        assertEq(vault.positionOf(btc).shortHedge, 0);
    }

    function test_callbackAuthEnforced() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        vault.onUniswapSwap(address(deltaReactive), POOL_ID, -500, 0, 0, block.timestamp);

        address other = address(0xBAD);
        vm.prank(SYSTEM);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, other, address(deltaReactive))
        );
        vault.onUniswapSwap(other, POOL_ID, -500, 0, 0, block.timestamp);
    }

    function testFuzz_alwaysConvergesToNeutral(int24 rawTick) public {
        int24 tick = int24(bound(int256(rawTick), -5000, 5000));
        poolManager.emitSwap(POOL_ID, tick, 1 << 96, 1e18);
        _relayAll();

        (int256 net, uint256 driftBps,) = vault.netDeltaOf(MARKET);
        // Either rebalanced to 0, or within the 100 bps (1%) band
        assertTrue(net == 0 || driftBps < 100, "delta exceeded threshold after Reactive callback");
        assertEq(failedCallbacks, 0);
    }
}
