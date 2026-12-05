// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {DemoPoolSwapper, IPoolManagerV4, PoolKey} from "../src/DemoPoolSwapper.sol";
import {DeltaNeutralVault} from "../src/DeltaNeutralVault.sol";
import {UniswapDeltaReactive} from "../src/UniswapDeltaReactive.sol";
import {MockSystem} from "./mocks/MockSystem.sol";

/// @notice Runs against the real Uniswap v4 PoolManager on a Unichain Sepolia fork.
///         Skipped unless UNICHAIN_SEPOLIA_RPC is set:
///         UNICHAIN_SEPOLIA_RPC=https://... forge test --match-contract DemoPoolSwapperFork
contract DemoPoolSwapperForkTest is Test {
    address constant POOL_MANAGER = 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    address constant USDC = 0x31d0220469e10c4E71834a79b1f276d740d3768F;
    address payable constant SYSTEM = payable(0x8888888888888888888888888888888888888888);
    bytes32 constant SWAP_TOPIC = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
    bytes32 constant MARKET = keccak256("ETH-PERP");

    DemoPoolSwapper swapper;
    bool forked;

    /// sqrtPriceX96 of an ETH(18)/USDC(6) price in USD.
    function _sqrt(uint256 usd) internal pure returns (uint160) {
        // raw price = usd * 1e6 / 1e18; sqrtPriceX96 = sqrt(raw) * 2^96 = sqrt(usd * 1e-12) * 2^96
        return uint160(_isqrt(usd * 1e24) * (1 << 96) / 1e18);
    }

    function _isqrt(uint256 x) internal pure returns (uint256 y) {
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }

    function setUp() public {
        string memory rpc = vm.envOr("UNICHAIN_SEPOLIA_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
        // Not the live demo pool's key (fee 4242, see contracts/script/deploy.ts): that pool already exists on
        // Unichain Sepolia, so initialize() would revert PoolAlreadyInitialized. A fork never broadcasts, so a
        // fee of its own keeps this pool fresh on every run. Zero liquidity, so the fee changes no assertion.
        PoolKey memory key = PoolKey({currency0: address(0), currency1: USDC, fee: 4243, tickSpacing: 42, hooks: address(0)});
        swapper = new DemoPoolSwapper(IPoolManagerV4(POOL_MANAGER), key, _sqrt(1500));
    }

    function _swapLog(Vm.Log[] memory logs) internal view returns (Vm.Log memory l, bool found) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == POOL_MANAGER && logs[i].topics[0] == SWAP_TOPIC && logs[i].topics[1] == swapper.poolId()) {
                return (logs[i], true);
            }
        }
    }

    function test_createsPoolAndMovesPriceWithARealSwapEvent() public {
        if (!forked) return vm.skip(true);
        assertEq(swapper.currentSqrtPriceX96(), _sqrt(1500));

        for (uint256 i; i < 3; ++i) {
            uint160 target = [_sqrt(1455), _sqrt(1545), _sqrt(1300)][i];
            vm.recordLogs();
            swapper.moveTo(target);
            (Vm.Log memory l, bool found) = _swapLog(vm.getRecordedLogs());
            assertTrue(found, "no PoolManager.Swap for the demo pool");
            (int128 a0, int128 a1, uint160 sqrtP, uint128 liq,,) =
                abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
            assertEq(sqrtP, target, "swap did not land on the target price");
            assertEq(a0, 0);
            assertEq(a1, 0);
            assertEq(liq, 0);
            assertEq(swapper.currentSqrtPriceX96(), target);
        }

        vm.prank(address(0xBAD));
        vm.expectRevert(DemoPoolSwapper.NotOwner.selector);
        swapper.moveTo(_sqrt(1600));
        uint160 current = swapper.currentSqrtPriceX96();
        vm.expectRevert(DemoPoolSwapper.BadPrice.selector);
        swapper.moveTo(current);
    }

    /// Real PoolManager Swap -> UniswapDeltaReactive -> DeltaNeutralVault, with MockSystem playing Reactive.
    function test_realSwapDrivesTheVault() public {
        if (!forked) return vm.skip(true);
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        DeltaNeutralVault vault = new DeltaNeutralVault(IPayable(SYSTEM), predicted);
        UniswapDeltaReactive reactive = new UniswapDeltaReactive(
            block.chainid, POOL_MANAGER, block.chainid, address(vault), swapper.poolId(), 25
        );
        assertEq(address(reactive), predicted);
        // $100k at $1500, range +/-10%: 68.5578 ETH max inventory (same numbers as the /delta page).
        vault.configurePool(MARKET, swapper.poolId(), 68.5578e18, _sqrt(1350), _sqrt(1650), _sqrt(1500), 0, 100);
        uint256 entry = vault.positionOf(MARKET).shortHedge;

        vm.recordLogs();
        swapper.moveTo(_sqrt(1455));
        (Vm.Log memory l,) = _swapLog(vm.getRecordedLogs());
        IReactive.LogRecord memory r;
        r.chainId = block.chainid;
        r.contractAddress = l.emitter;
        r.topic0 = uint256(l.topics[0]);
        r.topic1 = uint256(l.topics[1]);
        r.topic2 = uint256(l.topics[2]);
        r.data = l.data;
        MockSystem(SYSTEM).deliver(address(reactive), r);

        DeltaNeutralVault.Position memory p = vault.positionOf(MARKET);
        assertEq(p.lastSqrtPriceX96, _sqrt(1455));
        assertGt(p.shortHedge, entry); // price fell: the short grew
        assertEq(p.shortHedge, p.spotDelta);
        assertApproxEqRel(p.spotDelta, 42.1604e18, 1e14);
    }
}
