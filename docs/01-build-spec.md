# Build Specification

## Summary & Core Decisions

**reTrade** enforces one shared long exposure cap across three automated trading strategies (**Market Maker**, **TWAP**, and **Agentic AI**) directly on-chain via **Reactive Network**, with zero keepers and zero centralized servers in the enforcement path. Caps are published on **Base Sepolia**, enforced on **Unichain Sepolia**, and hold even when every off-chain service is offline.

| Decision | Final Choice |
| --- | --- |
| Buildathon track | *Every Second Counts* (Reactive Omni Buildathon) |
| Chains | Base Sepolia (`84532`, cap origin), Reactive Lasna (`5318007`, relay), Unichain Sepolia (`1301`, execution & enforcement) |
| Active markets | `BTC-PERP`, `ETH-PERP`, `SOL-PERP` (isolated per-market books via `keccak256(symbol)`) |
| Smart contracts | 4 contracts: `LimitRegistry`, `DemoVenue`, `ExposureGuard`, `ExposureReactive` |
| Invariant | `filled + open <= limit` per market across all strategies combined |
| Hardening | Fail-closed when cap unset (`0`), O(1) live-order doubly-linked list, `pause`/`unpause`, `withdraw`, `nonReentrant`, zero-address checks |
| Deployment order | 1. `LimitRegistry` (Base) → 2. `DemoVenue` (Unichain) → 3. Predict `ExposureReactive` Lasna address from nonce → 4. `ExposureGuard` (Unichain) → 5. `ExposureReactive` (Lasna) |
| Off-chain stack | Node.js 22+ TypeScript (`viem`, `hono`, built-in `node:sqlite`), Next.js 16 + Wagmi + TanStack Query + TradingView `lightweight-charts` |

## Contract Responsibilities

1. **`LimitRegistry` (Base Sepolia)**: Stores `limits[trader][market] = (maxLong, nonce, updatedAt)` and emits `LimitSet`. Monotonic `nonce` guarantees ordering across chains.
2. **`ExposureReactive` (Reactive Lasna)**: Subscribes to `LimitSet` on Base Sepolia and `OrderFilled` / `OrderCancelled` on Unichain Sepolia (`DemoVenue`). Emits `Callback` instructions targeting `ExposureGuard` on Unichain Sepolia.
3. **`ExposureGuard` (Unichain Sepolia)**: Receives Reactive callbacks (`onLimitSet`, `onFill`, `onCancel`) authenticated by callback proxy + `rvmId`, enforces `filled + open <= limit` inside `placeBid`, trims oversubscribed bids, rejects when room is `0` or paused, and auto-cancels newest open bids (up to 8 per callback) when the cap is lowered.
4. **`DemoVenue` (Unichain Sepolia)**: Minimal perpetual bid book that knows nothing about `ExposureGuard`. Emits `OrderPlaced`, `OrderFilled`, and `OrderCancelled`.

## Gas & Callback Constraints

- Callback gas limit: `1,000,000` gas.
- Worst-case `onLimitSet` cancelling 8 live bids consumes `~370,619` gas (verified by `test_gasWorstCaseEnforce`), leaving ample safety margin.
- If more than 8 bids need cancellation after a sharp cap drop, anyone can call `ExposureGuard.enforce(market)` to continue cancelling excess live bids in O(1) per order.
