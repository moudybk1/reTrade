# Product Requirements Document (PRD)

**reTrade** gives automated crypto traders one shared long exposure cap per perpetual market across all active trading bots, enforced autonomously onchain through Reactive Network without relying on centralized risk servers.

## Problem Statement

Active traders commonly run multiple automated strategies simultaneously on one account:
- **Market Maker (MM)** posting resting bids,
- **TWAP** executing time-sliced accumulation batches, and
- **Agentic AI** taking directional entries.

Even when each strategy enforces its own local cap, combined exposure can breach the trader's portfolio risk limit. Offchain risk gates fail open whenever the risk server, keeper, or AI governor crashes.

## Goals & Non-Goals

### Goals
- Enforce `filled + open <= maxLongCap` onchain per market (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`).
- Allow the trader to govern risk caps from **Base Sepolia** and have them automatically enforced on **Unichain Sepolia** in ~2 seconds via **Reactive Lasna**.
- Trim oversubscribed bids to remaining room instead of reverting, and emit auditable onchain events (`Reserved`, `Rejected`, `Released`, `FillApplied`, `LimitApplied`).
- Provide a web trading terminal with live market charts, L2 depth, pre-trade guard verdicts, and 3-hop cross-chain transaction proofs.

### Non-Goals (Testnet Pilot Scope)
- Short-side exposure netting or automated market-selling of already-filled positions.
- Mainnet custody or multi-tenant vault accounting (one owner per `ExposureGuard`).
- Production exchange liquidity matching (`DemoVenue` is a minimal testnet order book).

## Functional Requirements

1. **Cross-Chain Cap Governance**: Trader publishes `setLimit(market, maxLong)` on Base Sepolia, and Reactive relays `onLimitSet` to Unichain Sepolia.
2. **Pre-Trade Guard Enforcement**: Operator or owner submits `placeBid(market, strategy, price, qty)` on Unichain Sepolia. The guard accepts it in full, trims it to the remaining room, or emits `Rejected`.
3. **Automatic Cap Reduction**: Lowering the cap below `filled + open` triggers immediate newest-first cancellation of resting bids on `DemoVenue`.
4. **Autonomous Fill & Cancel Accounting**: Venue fills and venue-side cancels update `ExposureGuard` via Reactive callbacks without trusting the trader or runner.
5. **Emergency Controls**: Owner can `pause()` / `unpause()` new bids (while keeping callbacks and cancels live) and `withdraw()` unused callback gas balances.
