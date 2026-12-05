// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {DeltaNeutralVault} from "../src/DeltaNeutralVault.sol";
import {UniswapDeltaReactive} from "../src/UniswapDeltaReactive.sol";
import {MockSystem} from "./mocks/MockSystem.sol";
import {MockUniswapV4PoolManager} from "./mocks/MockUniswapV4PoolManager.sol";

contract DeltaNeutralTest is Test {
    address payable constant SYSTEM = payable(0x8888888888888888888888888888888888888888);
    bytes32 constant MARKET = keccak256("ETH-PERP");
    bytes32 constant POOL_ID = keccak256("UNI-V4-ETH-USDC-3000");

    // Prices normalised so the entry price is 1: range [0.81, 1.21] = sqrt [0.9, 1.1].
    uint160 constant Q96 = uint160(1 << 96);
    uint160 constant SQRT_LOWER = Q96 * 9 / 10;
    uint160 constant SQRT_UPPER = Q96 * 11 / 10;
    uint256 constant LIQ = 100e18; // base inventory at or below the lower bound

    MockUniswapV4PoolManager poolManager;
    DeltaNeutralVault vault;
    UniswapDeltaReactive deltaReactive;

    uint256 callbacks;
    uint256 failedCallbacks;

    function setUp() public {
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        poolManager = new MockUniswapV4PoolManager();
        address predDelta = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        vault = new DeltaNeutralVault(IPayable(SYSTEM), predDelta);
        deltaReactive =
            new UniswapDeltaReactive(block.chainid, address(poolManager), block.chainid, address(vault), POOL_ID, 25);
        assertEq(address(deltaReactive), predDelta);

        vm.warp(1_800_000_000);
        vm.recordLogs();
        vault.configurePool(MARKET, POOL_ID, LIQ, SQRT_LOWER, SQRT_UPPER, Q96, 0, 100); // 1% drift band
    }

    /// x(P) / xMax = sqrtPa (sqrtPb - sqrtP) / (sqrtP (sqrtPb - sqrtPa)), in plain fractions of 1e18.
    function _expected(uint256 sqrtP1e18) internal pure returns (uint256) {
        uint256 a = 0.9e18;
        uint256 b = 1.1e18;
        if (sqrtP1e18 <= a) return LIQ;
        if (sqrtP1e18 >= b) return 0;
        return LIQ * a / sqrtP1e18 * (b - sqrtP1e18) / (b - a);
    }

    function _sqrt(uint256 sqrtP1e18) internal pure returns (uint160) {
        return uint160(uint256(Q96) * sqrtP1e18 / 1e18);
    }

    function _swap(uint256 sqrtP1e18, int24 tick) internal {
        poolManager.emitSwap(POOL_ID, tick, _sqrt(sqrtP1e18), 1e18);
        _relayAll();
    }

    function _record(Vm.Log memory l) internal view returns (IReactive.LogRecord memory r) {
        r.chainId = block.chainid;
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
                } else if (l.emitter == address(poolManager)) {
                    any = true;
                    MockSystem(SYSTEM).deliver(address(deltaReactive), _record(l));
                }
            }
            if (!any) return;
        }
    }

    function test_initialPositionIsFullyHedged() public view {
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertTrue(p.active);
        // At the entry price the LP holds 45% of its max base inventory: 0.9 * 0.1 / (1 * 0.2).
        assertApproxEqRel(p.spotDelta, 45e18, 1e9);
        assertEq(p.shortHedge, p.spotDelta);
        (int256 net, uint256 driftBps, bool needs) = vault.netDeltaOf(MARKET);
        assertEq(net, 0);
        assertEq(driftBps, 0);
        assertFalse(needs);
    }

    function test_exactConcentratedLiquidityMath() public view {
        for (uint256 s = 0.85e18; s <= 1.15e18; s += 0.01e18) {
            uint256 got = vault.computeSpotDelta(LIQ, SQRT_LOWER, SQRT_UPPER, _sqrt(s));
            assertApproxEqAbs(got, _expected(s), 1e9, "spot delta differs from x(P)");
        }
    }

    function test_priceDropAddsShort_priceRiseBuysBack() public {
        // Price falls (sqrt 0.95, P = 0.9025): the LP buys base, so the short grows to match.
        _swap(0.95e18, -1000);
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertApproxEqRel(p.spotDelta, _expected(0.95e18), 1e9); // ~71.05
        assertEq(p.shortHedge, p.spotDelta);
        assertGt(p.shortHedge, 45e18);
        assertEq(p.rebalanceCount, 1);
        assertEq(failedCallbacks, 0);

        // Price rises (sqrt 1.05, P = 1.1025): the LP sells base, so the short is bought back.
        _swap(1.05e18, 1000);
        p = vault.positionOf(MARKET);
        assertApproxEqRel(p.spotDelta, _expected(1.05e18), 1e9); // ~21.43
        assertEq(p.shortHedge, p.spotDelta);
        assertLt(p.shortHedge, 45e18);
        assertEq(p.rebalanceCount, 2);

        (int256 net,, bool needs) = vault.netDeltaOf(MARKET);
        assertEq(net, 0);
        assertFalse(needs);
    }

    function test_outOfRangeIsFullyHedgedOrFlat() public {
        // Below the range the LP is all base: the whole inventory is hedged, with no cap on the short.
        _swap(0.85e18, -3000);
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, LIQ);
        assertEq(p.shortHedge, LIQ);

        // Above the range the LP is all quote: no base left, so no hedge.
        _swap(1.2e18, 3000);
        p = vault.positionOf(MARKET);
        assertEq(p.spotDelta, 0);
        assertEq(p.shortHedge, 0);
    }

    function test_driftInsideBandTradesNothing() public {
        // sqrt 1.0005 moves LP delta by ~0.25% of max inventory, under the 1% band.
        _swap(1.0005e18, 10);
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertLt(p.spotDelta, 45e18);
        assertApproxEqRel(p.shortHedge, 45e18, 1e9); // hedge untouched
        assertEq(p.rebalanceCount, 0);
        (int256 net, uint256 driftBps, bool needs) = vault.netDeltaOf(MARKET);
        assertLt(net, 0); // slightly over-hedged, within band
        assertLt(driftBps, 100);
        assertFalse(needs);
    }

    function test_targetDeltaKeepsResidualLong() public {
        vault.setTargetDelta(MARKET, 10e18);
        vault.manualRebalance(MARKET, 0, Q96);
        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertApproxEqRel(p.shortHedge, 35e18, 1e9); // 45 spot - 10 target
        (int256 net,,) = vault.netDeltaOf(MARKET);
        assertApproxEqAbs(net, 10e18, 1e9);

        // A target above LP delta never turns the hedge into a long.
        vault.setTargetDelta(MARKET, 80e18);
        vault.manualRebalance(MARKET, 0, Q96);
        assertEq(vault.positionOf(MARKET).shortHedge, 0);
    }

    function test_reconfigureToAnotherPoolDropsTheOld() public {
        bytes32 newPool = keccak256("UNI-V4-ETH-USDC-500");
        vault.configurePool(MARKET, newPool, LIQ, SQRT_LOWER, SQRT_UPPER, Q96, 0, 100);
        assertEq(vault.poolToMarket(POOL_ID), bytes32(0));
        assertEq(vault.poolToMarket(newPool), MARKET);

        // A swap on the old pool no longer moves the position.
        _swap(0.95e18, -1000);
        assertEq(vault.positionOf(MARKET).rebalanceCount, 0);
    }

    function test_noiseTicksFilteredAtReactiveLayer() public {
        uint256 beforeCb = callbacks;
        _swap(1e18, 0); // first swap sets the baseline tick
        uint256 afterFirst = callbacks;
        assertEq(afterFirst, beforeCb + 1);

        // +10 ticks (< minTickDelta 25) is dropped by UniswapDeltaReactive: no callback paid for.
        _swap(1.0005e18, 10);
        assertEq(callbacks, afterFirst);

        // A swap on a foreign pool is ignored.
        poolManager.emitSwap(keccak256("OTHER-POOL"), -1500, _sqrt(0.9e18), 1e18);
        _relayAll();
        assertEq(callbacks, afterFirst);
    }

    function test_ownerOnlyAndValidation() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(DeltaNeutralVault.NotOwner.selector);
        vault.manualRebalance(MARKET, 0, Q96);

        vm.expectRevert(DeltaNeutralVault.InvalidRange.selector);
        vault.configurePool(MARKET, POOL_ID, LIQ, SQRT_UPPER, SQRT_LOWER, Q96, 0, 100);
        vm.expectRevert(DeltaNeutralVault.ZeroLiquidity.selector);
        vault.configurePool(MARKET, POOL_ID, 0, SQRT_LOWER, SQRT_UPPER, Q96, 0, 100);
        vm.expectRevert(DeltaNeutralVault.InactiveMarket.selector);
        vault.manualRebalance(keccak256("BTC-PERP"), 0, Q96);
    }

    function test_callbackAuthEnforced() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        vault.onUniswapSwap(address(deltaReactive), POOL_ID, -500, Q96, 0, block.timestamp);

        address other = address(0xBAD);
        vm.prank(SYSTEM);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, other, address(deltaReactive))
        );
        vault.onUniswapSwap(other, POOL_ID, -500, Q96, 0, block.timestamp);
    }

    function testFuzz_alwaysNeutralOrWithinBand(uint256 rawSqrt, int24 rawTick) public {
        uint256 s = bound(rawSqrt, 0.8e18, 1.25e18);
        int24 tick = int24(bound(int256(rawTick), -5000, 5000));
        _swap(s, tick);

        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertApproxEqAbs(p.spotDelta, _expected(s), 1e9, "LP delta is not x(P)");
        assertLe(p.shortHedge, LIQ);
        (int256 net, uint256 driftBps,) = vault.netDeltaOf(MARKET);
        assertTrue(net == 0 || driftBps < 100, "net delta outside the band after the callback");
        assertEq(failedCallbacks, 0);
    }
}
