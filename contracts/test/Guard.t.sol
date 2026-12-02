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
import {MockSystem} from "./mocks/MockSystem.sol";

/// One EVM plays all three chains. MockSystem sits at 0x8888 as both the system contract
/// and the callback proxy; _relay() plays the Reactive network by handing every registry
/// and venue log to react().
contract GuardTest is Test {
    address payable constant SYSTEM = payable(0x8888888888888888888888888888888888888888);
    uint256 constant BASE = 84532;
    bytes32 constant MARKET = keccak256("BTC-PERP");
    uint8 constant MM = 1;
    uint8 constant TWAP = 2;
    uint8 constant AGENTIC = 3;

    address trader = address(0x7EAD);
    address operator = address(0xA11CE);

    LimitRegistry registry;
    DemoVenue venue;
    ExposureGuard guard;
    ExposureReactive reactive;

    uint256 callbacks; // callback requests seen by _relay()
    uint256 failedCallbacks;
    bytes lastPayload;

    function setUp() public {
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        registry = new LimitRegistry();
        venue = new DemoVenue();
        // Same circular dependency as the real deploy: predict the reactive address first.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        guard = new ExposureGuard(IPayable(SYSTEM), predicted, IDemoVenue(address(venue)), operator);
        reactive = new ExposureReactive(BASE, address(registry), block.chainid, address(venue), address(guard), trader);
        assertEq(address(reactive), predicted);
        vm.warp(1_800_000_000);
        vm.recordLogs();
    }

    // ------------------------------------------------------------------ helpers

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

    function _relay() internal {
        while (true) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool any;
            for (uint256 i; i < logs.length; ++i) {
                Vm.Log memory l = logs[i];
                if (l.emitter == SYSTEM) {
                    if (l.topics[0] == MockSystem.CallbackRequested.selector) {
                        ++callbacks;
                        (,,, lastPayload) = abi.decode(l.data, (uint256, address, uint64, bytes));
                    } else if (l.topics[0] == MockSystem.CallbackDelivered.selector) {
                        if (!abi.decode(l.data, (bool))) ++failedCallbacks;
                    }
                } else if (l.emitter == address(registry) || l.emitter == address(venue)) {
                    any = true;
                    MockSystem(SYSTEM).deliver(address(reactive), _record(l));
                }
            }
            if (!any) return;
        }
    }

    function _setLimit(uint256 maxLong) internal {
        vm.prank(trader);
        registry.setLimit(MARKET, maxLong);
        _relay();
    }

    function _bid(uint8 strategy, uint256 qty) internal returns (uint256 id, uint256 accepted) {
        vm.prank(operator);
        return guard.placeBid(MARKET, strategy, 60_000, qty);
    }

    function _fill(uint256 id, uint256 qty) internal {
        venue.fill(id, qty);
        _relay();
    }

    function _assertBook(uint256 limit, uint256 filled, uint256 open, uint256 remaining) internal view {
        (uint256 l,, uint256 f, uint256 o) = guard.books(MARKET);
        assertEq(l, limit, "limit");
        assertEq(f, filled, "filled");
        assertEq(o, open, "open");
        assertEq(guard.remaining(MARKET), remaining, "remaining");
    }

    function _asProxy() internal {
        vm.prank(SYSTEM);
    }

    // ------------------------------------------------------------------ guard

    /// The MVP acceptance scenario, docs/04-mvp.md, steps 0 to 8.
    function test_mvpScenario() public {
        _assertBook(0, 0, 0, 0); // 0

        (uint256 id, uint256 accepted) = _bid(AGENTIC, 10); // 1: no limit yet
        assertEq(id, 0);
        assertEq(accepted, 0);
        assertEq(venue.nextOrderId(), 1, "nothing reached the venue");

        _setLimit(100); // 2
        _assertBook(100, 0, 0, 100);

        (uint256 agentic,) = _bid(AGENTIC, 70); // 3
        _fill(agentic, 70);
        _assertBook(100, 70, 0, 30);

        (uint256 mm,) = _bid(MM, 20); // 4
        _assertBook(100, 70, 20, 10);

        (uint256 twap, uint256 got) = _bid(TWAP, 25); // 5: trimmed
        assertEq(got, 10);
        _assertBook(100, 70, 30, 0);
        (id, accepted) = _bid(MM, 1); // room is 0 now
        assertEq(accepted, 0);

        _fill(mm, 20); // 6
        _assertBook(100, 90, 10, 0);

        _setLimit(80); // 7: no operator tx involved, the callback cancels the TWAP bid
        _assertBook(80, 90, 0, 0);
        (,,,,, bool twapOpen) = venue.orders(twap);
        assertFalse(twapOpen);

        _setLimit(120); // 8
        (uint256 mm2,) = _bid(MM, 20);
        _assertBook(120, 90, 20, 10);
        venue.venueCancel(mm2);
        _relay();
        _assertBook(120, 90, 0, 30);
        assertEq(failedCallbacks, 0);
    }

    function test_fillIsIdempotentAndOrderIndependent() public {
        _setLimit(100);
        (uint256 id,) = _bid(MM, 20);

        _asProxy();
        guard.onFill(address(reactive), id, 12, 1);
        _assertBook(100, 12, 8, 80);
        _asProxy();
        guard.onFill(address(reactive), id, 12, 1); // duplicate
        _asProxy();
        guard.onFill(address(reactive), id, 5, 1); // older total arriving late
        _assertBook(100, 12, 8, 80);
        _asProxy();
        guard.onFill(address(reactive), 999, 5, 1); // not our order: no revert
        _asProxy();
        guard.onFill(address(reactive), id, 500, 1); // clamped to reserved
        _assertBook(100, 20, 0, 80);
    }

    function test_limitLoweredCancelsNewestFirst() public {
        _setLimit(100);
        (uint256 a,) = _bid(MM, 30);
        (uint256 b,) = _bid(TWAP, 30);
        (uint256 c,) = _bid(AGENTIC, 30);
        _setLimit(65); // 90 open: dropping c alone leaves 60
        (,,,, bool live) = guard.reservations(c);
        assertFalse(live);
        (,,,, live) = guard.reservations(b);
        assertTrue(live);
        (,,,, live) = guard.reservations(a);
        assertTrue(live);
        _assertBook(65, 0, 60, 5);
    }

    function test_staleLimitNonceIgnored() public {
        _setLimit(100); // nonce 1
        _asProxy();
        guard.onLimitSet(address(reactive), MARKET, 5, 1, 1); // replay
        _asProxy();
        guard.onLimitSet(address(reactive), MARKET, 5, 0, 1);
        _assertBook(100, 0, 0, 100);
        _asProxy();
        guard.onLimitSet(address(reactive), MARKET, 50, 3, 1); // newer wins
        _asProxy();
        guard.onLimitSet(address(reactive), MARKET, 70, 2, 1); // nonce 2 arrives late
        _assertBook(50, 0, 0, 50);
    }

    function test_callbackAuth() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        guard.onLimitSet(address(reactive), MARKET, 1000, 9, 1);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        guard.onFill(address(reactive), 1, 1, 1);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        guard.onCancel(address(reactive), 1, 1, 1);

        // Right proxy, but another reactive contract asked for the callback.
        address other = address(0xBAD);
        bytes memory err =
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, other, address(reactive));
        _asProxy();
        vm.expectRevert(err);
        guard.onLimitSet(other, MARKET, 1000, 9, 1);
        _asProxy();
        vm.expectRevert(err);
        guard.onFill(other, 1, 1, 1);
        _asProxy();
        vm.expectRevert(err);
        guard.onCancel(other, 1, 1, 1);
    }

    function test_operatorOnly() public {
        _setLimit(100);
        vm.prank(address(0xBAD)); // the test contract itself is the owner, which is allowed
        vm.expectRevert(ExposureGuard.NotOperator.selector);
        guard.placeBid(MARKET, MM, 1, 1);
        vm.prank(operator);
        vm.expectRevert(ExposureGuard.UnknownOrder.selector);
        guard.cancelBid(42);
        vm.prank(operator);
        vm.expectRevert(ExposureGuard.NotOwner.selector);
        guard.setOperator(operator);
    }

    function test_operatorCancelSettlesFromVenue() public {
        _setLimit(100);
        (uint256 id,) = _bid(MM, 40);
        venue.fill(id, 15); // fill callback has not arrived yet
        vm.expectEmit(true, true, false, true, address(guard));
        emit ExposureGuard.FillApplied(id, MARKET, 15, block.timestamp, block.timestamp);
        vm.prank(operator);
        guard.cancelBid(id);
        _assertBook(100, 15, 0, 85);
        _relay(); // the late OrderFilled and OrderCancelled change nothing
        _assertBook(100, 15, 0, 85);
    }

    function test_cancelFullyFilledOrderEmitsFillApplied() public {
        _setLimit(100);
        (uint256 id,) = _bid(MM, 40);
        venue.fill(id, 40); // fully filled on venue, callback still in flight
        vm.expectEmit(true, true, false, true, address(guard));
        emit ExposureGuard.FillApplied(id, MARKET, 40, block.timestamp, block.timestamp);
        vm.prank(operator);
        guard.cancelBid(id);
        _assertBook(100, 40, 0, 60);
        (,,,, bool live) = guard.reservations(id);
        assertFalse(live);
        _relay(); // late fill callback is a no-op
        _assertBook(100, 40, 0, 60);
    }

    /// Older live orders remain enforceable even after >60 closed orders are placed after them.
    function test_enforceReachesOldLiveOrdersPast60Closed() public {
        _setLimit(1000);
        (uint256 a,) = _bid(MM, 10);
        (uint256 b,) = _bid(TWAP, 10);
        (uint256 c,) = _bid(AGENTIC, 10);
        for (uint256 i; i < 70; ++i) {
            (uint256 id,) = _bid(TWAP, 1);
            venue.fill(id, 1);
        }
        _relay();
        _assertBook(1000, 70, 30, 900);

        _setLimit(0);
        _assertBook(0, 70, 0, 0);
        (,,,, bool liveA) = guard.reservations(a);
        (,,,, bool liveB) = guard.reservations(b);
        (,,,, bool liveC) = guard.reservations(c);
        assertFalse(liveA);
        assertFalse(liveB);
        assertFalse(liveC);
    }

    /// Worst case for the limit callback: scan 60 orders, cancel 8.
    function test_gasWorstCaseEnforce() public {
        _setLimit(1000);
        for (uint256 i; i < 8; ++i) {
            _bid(MM, 1);
        }
        for (uint256 i; i < 52; ++i) {
            (uint256 id,) = _bid(TWAP, 1);
            venue.fill(id, 1);
        }
        _relay();
        _assertBook(1000, 52, 8, 940);

        _asProxy();
        uint256 g = gasleft();
        guard.onLimitSet(address(reactive), MARKET, 0, 2, block.timestamp);
        uint256 used = g - gasleft();
        emit log_named_uint("onLimitSet worst case gas", used);
        assertLt(used, 700_000, "must fit the 1,000,000 callback gas limit with headroom");
        _assertBook(0, 52, 0, 0);
    }

    function test_enforceContinuesPastCancelCap() public {
        _setLimit(100);
        for (uint256 i; i < 12; ++i) {
            _bid(MM, 1);
        }
        _setLimit(0); // the callback cancels 8
        _assertBook(0, 0, 4, 0);
        assertEq(failedCallbacks, 0);
        guard.enforce(MARKET); // anyone can finish the job
        _assertBook(0, 0, 0, 0);
    }

    /// filled + open <= limit after any sequence, as long as the limit is never lowered,
    /// including while callbacks are still in flight.
    function testFuzz_neverAboveLimit(uint256 seed) public {
        uint256 limit = 100;
        _setLimit(limit);
        for (uint256 i; i < 40; ++i) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 op = seed % 6;
            uint256 qty = (seed >> 8) % 60 + 1;
            uint256 id = (seed >> 32) % venue.nextOrderId();
            if (op < 2) {
                _bid(uint8(qty % 3) + 1, qty);
            } else if (op == 2) {
                try venue.fill(id, qty) {} catch {}
            } else if (op == 3) {
                vm.prank(operator);
                try guard.cancelBid(id) {} catch {}
            } else if (op == 4) {
                try venue.venueCancel(id) {} catch {}
            } else {
                limit += qty;
                vm.prank(trader);
                registry.setLimit(MARKET, limit);
            }
            if ((seed >> 64) % 2 == 0) _relay(); // otherwise callbacks stay in flight
            (uint256 l,, uint256 f, uint256 o) = guard.books(MARKET);
            assertLe(f + o, l);
        }

        _relay();
        uint256 sumFilled;
        uint256 sumOpen;
        for (uint256 id = 1; id < venue.nextOrderId(); ++id) {
            (,,, uint256 qty, uint256 filled, bool open) = venue.orders(id);
            sumFilled += filled;
            if (open) sumOpen += qty - filled;
        }
        _assertBook(limit, sumFilled, sumOpen, limit - sumFilled - sumOpen);
        assertEq(failedCallbacks, 0);
    }

    // ------------------------------------------------------------------ reactive

    function test_reactivePayloads() public {
        _setLimit(100);
        assertEq(
            lastPayload,
            abi.encodeWithSignature(
                "onLimitSet(address,bytes32,uint256,uint256,uint256)", address(0), MARKET, 100, 1, block.timestamp
            )
        );

        (uint256 id,) = _bid(MM, 20);
        _fill(id, 7);
        assertEq(
            lastPayload,
            abi.encodeWithSignature("onFill(address,uint256,uint256,uint256)", address(0), id, 7, block.timestamp)
        );

        venue.venueCancel(id);
        _relay();
        assertEq(
            lastPayload,
            abi.encodeWithSignature("onCancel(address,uint256,uint256,uint256)", address(0), id, 7, block.timestamp)
        );
        assertEq(callbacks, 3);
        assertEq(reactive.callbacksRequested(), 3);
    }

    function test_reactiveDropsStaleAndForeignEvents() public {
        _setLimit(100);
        (uint256 id,) = _bid(MM, 20);
        _fill(id, 7);
        uint256 before = reactive.callbacksRequested();

        IReactive.LogRecord memory r;
        r.chainId = block.chainid;
        r.contractAddress = address(venue);
        r.topic0 = uint256(DemoVenue.OrderFilled.selector);
        r.topic1 = id;
        r.topic2 = uint256(uint160(address(guard)));
        r.data = abi.encode(uint256(7), uint256(7), block.timestamp);
        MockSystem(SYSTEM).deliver(address(reactive), r); // duplicate
        r.data = abi.encode(uint256(3), uint256(3), block.timestamp);
        MockSystem(SYSTEM).deliver(address(reactive), r); // out of order

        r.topic2 = uint256(uint160(address(this))); // someone else's order on the same venue
        r.data = abi.encode(uint256(9), uint256(9), block.timestamp);
        MockSystem(SYSTEM).deliver(address(reactive), r);

        r.contractAddress = address(0xFA4E); // right event, wrong contract
        r.topic2 = uint256(uint160(address(guard)));
        MockSystem(SYSTEM).deliver(address(reactive), r);

        vm.prank(address(0xBEEF)); // another trader on the same registry
        registry.setLimit(MARKET, 1_000_000);
        _relay();

        assertEq(reactive.callbacksRequested(), before);
        _assertBook(100, 7, 13, 80);
    }

    function test_reactOnlySystem() public {
        IReactive.LogRecord memory r;
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        reactive.react(r);
    }

    function test_pauseBlocksNewBidsButAllowsCallbacksAndCancels() public {
        _setLimit(100);
        (uint256 openId,) = _bid(MM, 20);

        vm.prank(operator);
        vm.expectRevert(ExposureGuard.NotOwner.selector);
        guard.pause();

        guard.pause();
        assertTrue(guard.paused());

        // New bids are rejected without reverting, nothing hits the venue
        uint256 nextBefore = venue.nextOrderId();
        (uint256 id, uint256 accepted) = _bid(AGENTIC, 10);
        assertEq(id, 0);
        assertEq(accepted, 0);
        assertEq(venue.nextOrderId(), nextBefore);

        // Callbacks still settle while paused
        _fill(openId, 10);
        _assertBook(100, 10, 10, 80);

        // Operator cancel still works while paused
        vm.prank(operator);
        guard.cancelBid(openId);
        _assertBook(100, 10, 0, 90);

        // Unpause re-enables trading
        guard.unpause();
        assertFalse(guard.paused());
        (, accepted) = _bid(AGENTIC, 10);
        assertEq(accepted, 10);
    }

    function test_withdrawOwnerOnly() public {
        vm.deal(address(guard), 1 ether);
        vm.deal(address(reactive), 1 ether);
        address payable to = payable(address(0xCAFE));

        vm.prank(operator);
        vm.expectRevert(ExposureGuard.NotOwner.selector);
        guard.withdraw(to, 0.5 ether);

        vm.prank(operator);
        vm.expectRevert(ExposureReactive.NotOwner.selector);
        reactive.withdraw(to, 0.5 ether);

        vm.expectRevert(ExposureGuard.ZeroAddress.selector);
        guard.withdraw(payable(address(0)), 0.1 ether);

        guard.withdraw(to, 0.4 ether);
        reactive.withdraw(to, 0.3 ether);
        assertEq(to.balance, 0.7 ether);
        assertEq(address(guard).balance, 0.6 ether);
        assertEq(address(reactive).balance, 0.7 ether);
    }

    function test_multiMarketIsolation() public {
        bytes32 ethMarket = keccak256("ETH-PERP");

        // Set independent caps on BTC-PERP and ETH-PERP
        _setLimit(100);
        vm.prank(trader);
        registry.setLimit(ethMarket, 50);
        _relay();

        (uint256 btcOrder,) = _bid(MM, 40);
        vm.prank(operator);
        (uint256 ethOrder, uint256 ethAccepted) = guard.placeBid(ethMarket, TWAP, 3200, 30);
        assertEq(ethAccepted, 30);

        // Lower ETH-PERP cap to 0: only ETH-PERP order is cancelled, BTC-PERP stays untouched
        vm.prank(trader);
        registry.setLimit(ethMarket, 0);
        _relay();

        (,,,, bool btcLive) = guard.reservations(btcOrder);
        (,,,, bool ethLive) = guard.reservations(ethOrder);
        assertTrue(btcLive, "BTC order must remain live");
        assertFalse(ethLive, "ETH order must be cancelled");

        _assertBook(100, 0, 40, 60);
        (uint256 ethLim,, uint256 ethFilled, uint256 ethOpen) = guard.books(ethMarket);
        assertEq(ethLim, 0);
        assertEq(ethFilled, 0);
        assertEq(ethOpen, 0);
    }
}
