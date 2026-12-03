# reTrade

One shared long exposure cap across multiple automated trading strategies, enforced on-chain through **Reactive Network**.
No keeper, no centralized server in the enforcement path.

**Testnet pilot. Unaudited. Not financial advice.**

Built for the Reactive Omni Buildathon — track *Every Second Counts*.

## The Problem

Automated trading desks run multiple strategies (Market Maker, TWAP, and Agentic AI) on the same account. Even when each strategy obeys its own local risk limit, all three can simultaneously accumulate long exposure on the same market and breach the trader's overall risk tolerance. Traditional risk gates live off-chain: if the server or AI governor goes offline, nothing enforces the shared cap.

**reTrade** enforces one simple invariant directly on-chain across all three strategies:

```text
filled + open <= maxLongCap
```

## How It Works

```mermaid
flowchart LR
  subgraph Base["Base Sepolia (Risk Cap Origin)"]
    REG[LimitRegistry]
  end
  subgraph Lasna["Reactive Lasna (Autonomous Relay)"]
    RX[ExposureReactive]
  end
  subgraph Uni["Unichain Sepolia (Execution & Enforcement)"]
    VEN[DemoVenue]
    GRD[ExposureGuard]
  end
  TRADER[Trader] --> REG
  REG -- LimitSet --> RX
  VEN -- OrderFilled / OrderCancelled --> RX
  RX -- callback --> GRD
  GRD -- order / cancel --> VEN
  BOTS[Bots: MM / TWAP / Agentic] --> GRD
```

1. **Set Max Cap (Base Sepolia).** The trader calls `LimitRegistry.setLimit(market, maxLong)`. `ExposureReactive` on Reactive Lasna listens for `LimitSet` and triggers `ExposureGuard.onLimitSet()` on Unichain Sepolia (~2 s).
2. **Place Bot Order (Unichain Sepolia).** Any strategy calls `ExposureGuard.placeBid()`. The guard calculates `room = limit - filled - open`, automatically trims the order if it exceeds remaining room, reserves capacity, and forwards the order to `DemoVenue` in the same transaction. Zero room emits `Rejected` instead of reverting.
3. **Venue Fills & Cancels.** `DemoVenue` knows nothing about `ExposureGuard` — it simply emits `OrderFilled` and `OrderCancelled`. Reactive Network converts those logs into `onFill()` and `onCancel()` callbacks back to `ExposureGuard`.
4. **Automatic Cap Lowering.** Inside `onLimitSet()`, if the new cap is below current exposure, `ExposureGuard` immediately cancels the newest open bids until `filled + open <= limit` — with zero reliance on any runner, indexer, or frontend.

Until a fill callback settles, filled size remains reserved as `open`, so any network delay can only make enforcement stricter, never looser.

### Why Reactive Network

- The trading venue never calls the risk guard directly; Reactive watches venue events autonomously with no centralized keeper.
- Risk limits are governed on one chain (**Base Sepolia**) and enforced on another (**Unichain Sepolia**).
- The shared exposure cap remains enforced even if the frontend, indexer, and strategy runners are completely offline.

## Live Testnet Contracts

| Contract | Chain | Address |
| --- | --- | --- |
| `LimitRegistry` | Base Sepolia (`84532`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.basescan.org/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `ExposureReactive` | Reactive Lasna (`5318007`) | [`0x33004cfeba63bd467531a360f5ffb995ea250d92`](https://lasna.reactscan.net/address/0x33004cfeba63bd467531a360f5ffb995ea250d92) |
| `ExposureGuard` | Unichain Sepolia (`1301`) | [`0x36fcdb1f36be4c7f010c62397480f0fde2f067e3`](https://sepolia.uniscan.xyz/address/0x36fcdb1f36be4c7f010c62397480f0fde2f067e3) |
| `DemoVenue` | Unichain Sepolia (`1301`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.uniscan.xyz/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |

Deployed addresses and block heights are stored in [`deployments.json`](deployments.json).
Active perpetual markets: **`BTC-PERP`**, **`ETH-PERP`**, and **`SOL-PERP`** (each with isolated on-chain exposure books).

## Verified Cross-Chain Proof & Latency

Transaction hashes for every step of the 9-step acceptance scenario are recorded in [`LOOP.md`](LOOP.md) via `npm run demo` (origin tx, Reactive Lasna tx, and Unichain callback tx across limit, fill, and cancel paths).

Latency is measured on-chain (`callbackTimestamp - originTimestamp`, 1 s block timestamp resolution):

| Path | Loops | Median | Max |
| --- | --- | --- | --- |
| Limit (`Base Sepolia → Unichain Sepolia`) | 10 | ~2 s (3.0 s wall clock) | ~3 s (4.1 s wall clock) |
| Fill (`Unichain Sepolia → Unichain Sepolia`) | 10 | ~2 s (3.5 s wall clock) | ~3 s (4.4 s wall clock) |

Re-measure anytime with `npm run latency -- --path limit --count 10` or `--path fill`.

## Web Terminal Features

- **Unified Pro Trading Terminal (`/`)**: Interactive 3-step guide, live Shared Exposure Guard hero bar, TradingView candlestick & volume chart with open-bid overlays, live side-by-side L2 Market Depth, stepped Exposure History chart, dual-mode execution & cap control rail, and tabbed Open Orders / Order History / Guard Decisions / Cross-Chain Proofs / Cap History.
- **Perpetual Markets Overview (`/markets`)**: Multi-market table across `BTC-PERP`, `ETH-PERP`, and `SOL-PERP` with official vector asset logos, live mark prices, cap utilization, and 1-click terminal navigation.
- **Reactive Proof & Audit (`/loop`)**: Live 3-hop cross-chain transaction ledger, interactive latency histogram, and verified contract addresses.

## Quick Start

Requires **Node.js 22.18+** and **Foundry**.

```bash
git submodule update --init --recursive
npm install
npm run build:contracts
npm run test:contracts
```

### Local Mode (No Testnet Funds Needed)

Spins up three local Anvil nodes with real chain IDs plus a local Reactive relay (`contracts/test/mocks/MockSystem.sol`, `runner/local.ts`):

```bash
npm run local                                  # terminal 1: chains, deploy, relay
LOCAL=1 npm run demo                           # terminal 2: 9-step scenario -> LOOP.local.md
LOCAL=1 npm run indexer                        # terminal 2: read-only API on :4000
cd web && npm install && LOCAL=1 npm run dev   # terminal 3: web terminal on :3000
LOCAL=1 npm run runner                         # optional: run 3 automated bots
LOCAL=1 npm run taker -- --auto                # optional: auto-fill resting bids
```

### Live Testnet Mode

1. Copy `.env.example` to `.env` and populate fresh testnet keys (never use mainnet keys).
2. Fund the deployer on Base Sepolia (ETH), Unichain Sepolia (ETH), and Reactive Lasna (`lREACT` via Base Sepolia faucet `0x2afaFD298b23b62760711756088F75B7409f5967`). Fund operator & taker with small ETH on Unichain Sepolia.
3. Verify configuration and run:

```bash
npm run check:testnet              # verifies .env, RPC chain IDs, and wallet balances
npm run deploy                     # deploys all 4 contracts -> deployments.json
npm run demo                       # runs 9-step acceptance loop -> LOOP.md
npm run indexer                    # starts event syncer + REST API on :4000
npm run build:web && cd web && npm run start   # starts web terminal on :3000
```

| Command | Description |
| --- | --- |
| `npm run check:testnet` | Pre-flight check for `.env`, RPC connectivity, and ETH / lREACT balances |
| `npm run deploy` | Deploys all 4 contracts using deterministic nonce prediction on Lasna |
| `npm run demo` | Executes the 9-step acceptance scenario and writes `LOOP.md` |
| `npm run runner` | Runs Market Maker, TWAP, and Agentic strategies continuously through the guard |
| `npm run taker -- --order <id> --qty <n>` | Fills a live order on `DemoVenue` (`--auto` fills continuously) |
| `npm run latency -- --path limit\|fill --count 10` | Measures cross-chain Reactive callback latency |
| `npm run indexer` | Syncs events across all 3 chains into SQLite and serves the REST API |
| `npm run build:web` / `npm run web` | Builds and serves the Next.js trading terminal |
| `npm run typecheck` | Typechecks root TypeScript scripts and the Next.js web app |

## Repository Structure

```text
contracts/   LimitRegistry, DemoVenue, ExposureGuard, ExposureReactive, 18 Foundry tests & scripts
runner/      Guard client, 9-step demo, 3-bot runner, taker, latency benchmark, local relay
indexer/     3-chain event syncer, SQLite read model, read-only Hono REST API
web/         Next.js Pro Trading Terminal (Obsidian & Electric Mint design system)
shared/      Chain definitions, active market registry, and contract ABIs
docs/        Full English engineering specifications (architecture, PRD, UX, API, DB, security)
```

### Smart Contract Test Coverage (`18/18` Passing)

Foundry tests (`contracts/test/Guard.t.sol`) verify: fail-closed rejection before cap is set, automatic order trimming, idempotent & out-of-order fills, newest-first cancellation on cap lowering (including O(1) live-list traversal past >60 closed orders), stale nonce rejection, callback sender authentication, venue cancels, operator cancel settling filled orders, multi-market isolation, emergency `pause`/`unpause`, owner `withdraw`, reentrancy protection, 256-run fuzz invariant with in-flight callbacks, reactive payload deduplication, and worst-case `onLimitSet` callback gas (`~370k` vs `1,000,000` gas limit).

## Limitations

- Testnet pilot only; contracts are unaudited.
- Long side only; one trader owner per `ExposureGuard` instance.
- `ExposureGuard` never market-sells filled positions. Lowering the cap below `filled` cancels open bids and rejects new buys without liquidating existing fills.
- A ~2 s propagation window exists between `LimitSet` on Base Sepolia and `LimitApplied` on Unichain Sepolia; lowering the cap automatically cancels any excess bids that entered during that window.
- Each `onLimitSet` callback cancels up to 8 open bids per transaction to stay safely under callback gas limits; anyone can call `enforce(market)` to continue clearing remaining excess bids.

## License

MIT
