# System Blueprint

**reTrade** consists of two strictly separated layers: four on-chain smart contracts that enforce exposure limits autonomously, and three off-chain processes (`runner`, `indexer`, `web`) that can be shut down at any moment without weakening the cap.

## Architectural Principles

1. **On-chain enforcement only.** No off-chain service can bypass or loosen `filled + open <= limit`.
2. **Fail closed.** Before a cap is set (or when cap is `0` or paused), every new buy order is rejected on-chain.
3. **Idempotent cross-chain messaging.** `onLimitSet` carries a monotonic `nonce`; `onFill` carries cumulative `filledTotal`. Duplicate or out-of-order callbacks are safely ignored.
4. **Conservative under latency.** While a `fill` callback is in flight, the size remains counted under `open`, so latency can only make the guard stricter, never looser.
5. **Read-only off-chain API.** The indexer is a pure projection rebuilt from chain logs; the web UI signs all mutations directly from the user's wallet.

## Component Map

```mermaid
flowchart TB
  subgraph OnChain["On-Chain Enforcement Layer (Source of Truth)"]
    REG["LimitRegistry (Base Sepolia)"]
    RX["ExposureReactive (Reactive Lasna)"]
    GRD["ExposureGuard (Unichain Sepolia)"]
    VEN["DemoVenue (Unichain Sepolia)"]
    REG -->|LimitSet| RX
    VEN -->|OrderFilled / OrderCancelled| RX
    RX -->|onLimitSet / onFill / onCancel| GRD
    GRD -->|place / cancel| VEN
  end

  subgraph OffChain["Off-Chain Layer (Optional, Restartable)"]
    RUN["Runner (MM / TWAP / Agentic + Taker)"]
    IDX["Indexer (3-Chain Log Sync + SQLite + Hono REST API)"]
    WEB["Web Terminal (Next.js + Wagmi + TradingView Charts)"]
    RUN -->|placeBid / cancelBid| GRD
    IDX -->|eth_getLogs| REG
    IDX -->|eth_getLogs| RX
    IDX -->|eth_getLogs| GRD
    IDX -->|eth_getLogs| VEN
    WEB -->|REST polling| IDX
    WEB -->|RPC reads & wallet txs| REG
    WEB -->|RPC reads & wallet txs| GRD
    WEB -->|RPC wallet txs| VEN
  end
```

## Fault Tolerance

- **Indexer offline**: On-chain contract reads (`books`, `limits`, `paused`) and wallet writes keep working directly via RPC.
- **Runner offline**: Lowering the cap on Base Sepolia still cancels excess open bids on Unichain Sepolia via Reactive callback.
- **Database deleted**: Deleting `indexer/data.sqlite` and restarting `npm run indexer` reconstructs the full read model from deployment blocks.

## Uniswap v4 Delta-Neutral Extension

In addition to the 4 core exposure-guard contracts, `contracts/src/` includes two optional contracts for Uniswap v4 liquidity hedging: one Reactive contract (`UniswapDeltaReactive`) and one destination callback contract (`DeltaNeutralVault`). **Neither is deployed on the testnets**: they are code + Foundry tests (`contracts/test/DeltaNeutral.t.sol`) only.

- **`UniswapDeltaReactive` (Reactive Lasna)**: Subscribes to canonical Uniswap v4 `PoolManager.Swap` events on Unichain Sepolia (`0x00b036b58a818b1bc34d502d3fe730db729e62ac`) or Base Sepolia (`0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`), drops sub-threshold noise ticks (`< minTickDelta`), and triggers `DeltaNeutralVault.onUniswapSwap()` in ~2 s.
- **`DeltaNeutralVault` (Unichain Sepolia)**: Recomputes the LP's base inventory exactly from the pool's `sqrtPriceX96` within `[sqrtPriceLower, sqrtPriceUpper]` and, when `|net delta - targetDelta|` crosses the drift band, resizes the target perp short hedge (`shortHedge = spotDelta - targetDelta`, never negative). The hedge is a short, so it is not limited by `ExposureGuard`'s long cap. It records the hedge trades and places no orders.
- Deployed on testnet with `npm run deploy -- --delta-only --demo-pool` (or with the core set via `--with-delta`). On testnet the reactive watches a liquidity-free demo ETH/USDC pool created by `DemoPoolSwapper` on the canonical PoolManager, moved only by `npm run delta:move`, so Reactive is billed per move rather than per market swap. The indexer fills `delta_rebalances` (`GET /api/v1/delta/rebalances`) and `/delta` shows the live vault next to the simulator.
