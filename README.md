# reTrade

One shared long exposure cap across multiple automated trading strategies, enforced on-chain through **Reactive Network**.
No keeper, no centralized server in the enforcement path.

**Testnet pilot. Unaudited. Not financial advice.**

Built for the Reactive Omni Buildathon, *Every Second Counts* track.

**Live:** https://retradex.xyz (landing page) · https://app.retradex.xyz (web terminal on Unichain Sepolia / Base Sepolia / Reactive Lasna testnets).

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
3. **Venue Fills & Cancels.** `DemoVenue` knows nothing about `ExposureGuard`. It only emits `OrderFilled` and `OrderCancelled`. Reactive Network converts those logs into `onFill()` and `onCancel()` callbacks back to `ExposureGuard`.
4. **Automatic Cap Lowering.** Inside `onLimitSet()`, if the new cap is below current exposure, `ExposureGuard` immediately cancels the newest open bids until `filled + open <= limit`, without relying on any runner, indexer, or frontend.
5. **Uniswap v4 delta-neutral extension (live on testnet).** `UniswapDeltaReactive` subscribes to Uniswap v4 `PoolManager.Swap` events (Unichain Sepolia `0x00b036b58a818b1bc34d502d3fe730db729e62ac`); when a swap moves the LP tick beyond `minTickDelta`, it calls `DeltaNeutralVault.onUniswapSwap()`, which recomputes the LP's base inventory exactly from the pool's `sqrtPriceX96` (concentrated-liquidity math) and, once net delta drifts past the band, resizes the target perp `shortHedge` to that inventory, so net delta returns to 0 (price down: the short grows; price up: it is bought back). The hedge is a short, so it reduces long exposure and is not limited by `ExposureGuard`'s long cap. The vault records the target short and each hedge trade (`DeltaRebalanced`); it places no orders itself. On testnet it watches a demo ETH/USDC v4 pool on the canonical PoolManager, created by `DemoPoolSwapper` without liquidity: its price moves only on `npm run delta:move`, through a real `PoolManager.Swap`, so Reactive is billed per move (~0.015 lREACT) instead of per market swap (a live pool with ~180 swaps/hour would burn ~1 lREACT/hour). Measured live: Swap on Unichain → Lasna → vault callback in 3.9 s and 4.5 s. Covered by the Foundry tests in `contracts/test/DeltaNeutral.t.sol` and, against the real PoolManager on a fork, `contracts/test/DemoPoolSwapper.fork.t.sol`.

Until a fill callback settles, filled size remains reserved as `open`, so any network delay can only make enforcement stricter, never looser.

### Why Every Second Counts (Reactive Omni vs Alternatives)

| Architecture | Median Enforcement | Unhedged Risk Window (at 5 qty/s) | Speedup | Trust Model |
| --- | --- | --- | --- | --- |
| **reTrade · Reactive Omni** (`Base 200ms → Lasna ~1s → Unichain 1s`) | **~2.0 s** (3.0 s wall) | **~10 qty** | **1× baseline** | Autonomous on-chain · Zero keeper |
| Off-Chain Polling Keeper / Cron | ~32.0 s | ~160 qty | 16× slower | Centralized server · Fails if offline |
| Standard Cross-Chain Bridge | ~300.0 s | ~1,500 qty | 150× slower | Multi-minute lag · High delta drift |

- The trading venue never calls the risk guard directly; Reactive watches its events autonomously with no centralized keeper.
- Risk limits are governed on **Base Sepolia (200ms blocks)** and enforced on **Unichain Sepolia (1s blocks)**.
- The shared exposure cap stays enforced even if the frontend, indexer, and strategy runners are completely offline. The delta-neutral hedge follows the same model: the vault reacts to the pool's Swap events with no runner in the path.

## Live Testnet Contracts

| Contract | Chain | Address |
| --- | --- | --- |
| `LimitRegistry` | Base Sepolia (`84532`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.basescan.org/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `ExposureReactive` | Reactive Lasna (`5318007`) | [`0x33004cfeba63bd467531a360f5ffb995ea250d92`](https://lasna.reactscan.net/address/0x33004cfeba63bd467531a360f5ffb995ea250d92) |
| `ExposureGuard` | Unichain Sepolia (`1301`) | [`0x36fcdb1f36be4c7f010c62397480f0fde2f067e3`](https://sepolia.uniscan.xyz/address/0x36fcdb1f36be4c7f010c62397480f0fde2f067e3) |
| `DemoVenue` | Unichain Sepolia (`1301`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.uniscan.xyz/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `Uniswap v4 PoolManager` | Unichain Sepolia (`1301`) | [`0x00b036b58a818b1bc34d502d3fe730db729e62ac`](https://sepolia.uniscan.xyz/address/0x00b036b58a818b1bc34d502d3fe730db729e62ac) |
| `Uniswap v4 PoolManager` | Base Sepolia (`84532`) | [`0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`](https://sepolia.basescan.org/address/0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408) |
| `DeltaNeutralVault` | Unichain Sepolia (`1301`) | [`0x3d19c9cba454fc91a087c176ad3e31536f0be0e4`](https://sepolia.uniscan.xyz/address/0x3d19c9cba454fc91a087c176ad3e31536f0be0e4) |
| `UniswapDeltaReactive` | Reactive Lasna (`5318007`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://lasna.reactscan.net/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `DemoPoolSwapper` (demo ETH/USDC v4 pool `0xc31287…443c`) | Unichain Sepolia (`1301`) | [`0xd500b663587ad3147f5d89bacdaafa2f22a07856`](https://sepolia.uniscan.xyz/address/0xd500b663587ad3147f5d89bacdaafa2f22a07856) |

The delta pair was added later with `npm run deploy -- --delta-only --demo-pool` (core contracts untouched); the ETH-PERP position is $100k, ±10% around $1,413.85, 1% drift band (`npm run delta:configure`).

Source is verified on Blockscout (Base Sepolia, Unichain Sepolia) and Sourcify (Lasna); re-run with `bash contracts/script/verify.sh` (set `ETHERSCAN_API_KEY` to also verify on Basescan/Uniscan).

Deployed addresses and block heights are stored in [`deployments.json`](deployments.json).
Active perpetual markets: **`BTC-PERP`**, **`ETH-PERP`**, and **`SOL-PERP`** (each with isolated on-chain exposure books).

## Verified Cross-Chain Proof & Latency

Transaction hashes for every step of the 9-step acceptance scenario are recorded in [`LOOP.md`](LOOP.md) via `npm run demo` (origin tx, Reactive Lasna tx, and Unichain callback tx across limit, fill, and cancel paths).

Latency is measured on-chain across **39 verified live testnet loops** (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`; `callbackTimestamp - originTimestamp`, 1 s block timestamp resolution):

| Path | Verified Loops | Median (p50) | p95 | Max |
| --- | --- | --- | --- | --- |
| Limit (`Base Sepolia → Lasna → Unichain Sepolia`) | 25 | ~2 s (3.0 s wall) | ~3 s | ~5 s |
| Fill (`Unichain Sepolia → Lasna → Unichain Sepolia`) | 13 | ~2 s (3.5 s wall) | ~3 s | ~3 s |
| Cancel (`Unichain Sepolia → Lasna → Unichain Sepolia`) | 1 | ~2 s (3.4 s wall) | ~2 s | ~2 s |

Re-measure anytime with `npm run latency -- --path limit|fill|cancel --count 10` (prints p50/p95/max + risk-window comparison).

## Web Terminal Features

- **Landing page (`/`)** and **Unified Pro Trading Terminal (`/trade`)**: Flat Shared Exposure Guard command strip, TradingView candlestick & volume chart and live side-by-side L2 Market Depth (reference data: Hyperliquid mainnet, off-chain) with DemoVenue open-bid (Unichain Sepolia) and simulated LP range overlays, stepped Exposure History chart, 3-mode execution ticket (`Bot Order` (long only) · `Delta Hedge` (simulated perp short) · `Risk Cap`), and tabbed Open Orders / Order History / Guard Decisions / Cross-Chain Proofs / Cap History / **Smart Money (Nansen)**.
- **Nansen Smart Money Signal Layer (`/api/nansen` + `runner/run.ts`)**: Server-side integration with `POST https://api.nansen.ai/api/v1/smart-money/perp-trades` restricted to `BTC`, `ETH`, and `SOL` with 15-minute disk+memory caching (`.nansen-cache.json`) and 60s refresh cooldown to minimize credit usage. Classifies true directional order flow (`Open/Add Long` + `Reduce/Close Short` = Buying pressure vs `Open/Add Short` + `Reduce/Close Long` = Selling pressure) and bridges signals directly to `Agentic AI` bids or `Base Sepolia` Risk Cap tightening. The Agentic bot in `runner/run.ts` reads the same signal from `/api/nansen` (at most once an hour), so the bot and the UI share one key and one cache.
- **Uniswap v4 Delta-Neutral Simulator (`/delta`)**: Client-side simulator with the vault's rules: concentrated liquidity delta curve across `[Pa, Pb]`, a perp short opened at LP delta, swap shock with a 3-hop rebalance trace that resizes the short only when drift crosses the band, hedged vs unhedged P&L (the residual is the gamma cost), live vault state on Unichain Sepolia, and unhedged drift cost comparison (`Reactive Omni ~2s` vs Keeper vs Bridge). The `DeltaRebalanced` feed (`/api/v1/delta/rebalances`) streams the vault's real hedge trades.
- **Reactive Proof & Latency Explorer (`/loop`)**: Live 3-hop cross-chain transaction ledger (with verified testnet snapshot fallback when offline), interactive Risk Window Leakage benchmark, latency histogram, and verified contract addresses.
- **Single-VPS Deployment Kit (`deploy/`)**: systemd units (`deploy/systemd/`), `Caddyfile` (auto-HTTPS), and `deploy-vps.sh`. See [Production Deployment](#production-deployment).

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
| `npm run deploy -- --with-delta` | Also deploys `DeltaNeutralVault` (Unichain) + `UniswapDeltaReactive` (Lasna); optional `UNISWAP_V4_POOL_MANAGER`, `UNISWAP_V4_POOL_ID` |
| `npm run deploy -- --delta-only [--demo-pool]` | Adds only the delta pair to an existing deployment (core contracts and indexer DB untouched); `--demo-pool` also creates the liquidity-free demo ETH/USDC pool at the live ETH price. `DELTA_VAULT_FUND_ETH`, `DELTA_REACTIVE_FUND_REACT` set the funding |
| `npm run delta:configure -- --market ETH-PERP --capital 100000 --range 10 --band 1` | Registers the LP position on the vault around the pool's current price and opens the matching short (owner) |
| `npm run delta:move -- --shock=-3` (or `--price 1450`, `--mark`) | Moves the demo pool with one real v4 Swap and prints the vault's Reactive callback (owner) |
| `bash contracts/script/verify.sh` | Verifies the deployed sources on Blockscout + Sourcify (and Basescan/Uniscan when `ETHERSCAN_API_KEY` is set) |
| `npm run demo` | Executes the 9-step acceptance scenario and writes `LOOP.md` |
| `npm run runner` | Runs Market Maker, TWAP, and Agentic strategies continuously through the guard |
| `npm run taker -- --order <id> --qty <n>` | Fills a live order on `DemoVenue` (`--auto` fills continuously) |
| `npm run latency -- --path limit\|fill\|cancel --count 10` | Measures cross-chain Reactive callback latency |
| `npm run indexer` | Syncs events across all 3 chains into SQLite and serves the REST API |
| `npm run build:web` / `npm run web` | Builds and serves the Next.js trading terminal |
| `npm run typecheck` | Typechecks root TypeScript scripts and the Next.js web app |

### Production Deployment

Prod runs on a single VPS, from a git clone in `/opt/retrade`: the landing page at https://retradex.xyz and the app at https://app.retradex.xyz. Both are the same Next.js build; `web/proxy.ts` splits them by host when `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_APP_URL` are set (old `retradex.xyz/trade`-style links redirect to the app host). There is no CI/CD: merging to `main` does not deploy. To ship `main`, run on the VPS:

```bash
cd /opt/retrade && git pull origin main && bash deploy/deploy-vps.sh
```

The script installs dependencies, builds the web app, syncs the systemd units and restarts the services, then prints their health.

| Piece | Where |
| --- | --- |
| Web (Next.js) | systemd `retrade-web`, `127.0.0.1:3400` |
| Indexer API | systemd `retrade-indexer`, `127.0.0.1:4400` |
| Demo bots | systemd `retrade-runner`, only when `OPERATOR_PRIVATE_KEY` is in `.env`: BTC-PERP, one tick a minute, MM re-quotes after a 0.5% move, keeps 0.15 lREACT for live demos |
| Reverse proxy | Caddy, `/etc/caddy/Caddyfile` (copy in `deploy/Caddyfile`); `/api/v1/*` goes to the indexer, the rest to web |
| Node.js | `/opt/node22/bin` (not on the default `PATH`) |
| Secrets and public URLs | `/opt/retrade/.env`, never committed (`NEXT_PUBLIC_API_URL=/api/v1`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`) |
| Logs | `journalctl -u retrade-web -u retrade-indexer -f` |
| Health | `https://retradex.xyz/api/v1/health` |

## Repository Structure

```text
contracts/   LimitRegistry, DemoVenue, ExposureGuard, ExposureReactive, DeltaNeutralVault, UniswapDeltaReactive, DemoPoolSwapper, 29 Foundry tests (+2 fork) & scripts
runner/      Guard client, 9-step demo, 3-bot runner, taker, latency benchmark, local relay
indexer/     3-chain event syncer, SQLite read model, read-only Hono REST API
web/         Next.js landing page + Pro Trading Terminal (Estuary light/dark theme)
shared/      Chain definitions, active market registry, and contract ABIs
docs/        Full English engineering specifications (architecture, PRD, UX, API, DB, security)
```

### Smart Contract Test Coverage (`29/29` Passing: 18 Guard + 11 DeltaNeutral)

Foundry tests in `contracts/test/Guard.t.sol` verify: fail-closed rejection before cap is set, automatic order trimming, idempotent & out-of-order fills, newest-first cancellation on cap lowering (including O(1) live-list traversal past >60 closed orders), stale nonce rejection, callback sender authentication, venue cancels, operator cancel settling filled orders, multi-market isolation, emergency `pause`/`unpause`, owner `withdraw`, reentrancy protection, 256-run fuzz invariant with in-flight callbacks, reactive payload deduplication, and worst-case `onLimitSet` callback gas (`~370k` vs `1,000,000` gas limit).

`contracts/test/DemoPoolSwapper.fork.t.sol` (2 tests, run with `UNICHAIN_SEPOLIA_RPC` set; skipped otherwise) checks against the real Uniswap v4 PoolManager on a fork that the demo pool is created, every move emits a real `Swap` exactly at the target price with zero amounts, and that Swap drives `UniswapDeltaReactive` → `DeltaNeutralVault`.

`contracts/test/DeltaNeutral.t.sol` verifies: the position starts fully hedged, LP delta equals the exact concentrated-liquidity inventory x(P), a price drop grows the short and a rise buys it back (Uniswap v4 swap → Reactive → vault), out-of-range moves hedge all or nothing, in-band drift trades nothing, `targetDelta` keeps a residual long without ever flipping the hedge long, re-pointing a market to another pool, noise ticks and foreign pools filtered in the reactive contract, owner-only and input validation, callback sender authentication, and a 256-run fuzz that LP delta matches x(P) and net delta ends at 0 or inside the band.

## Limitations

- Testnet pilot only; contracts are unaudited.
- Long side only; one trader owner per `ExposureGuard` instance.
- `ExposureGuard` never market-sells filled positions. Lowering the cap below `filled` cancels open bids and rejects new buys without liquidating existing fills.
- A ~2 s propagation window exists between `LimitSet` on Base Sepolia and `LimitApplied` on Unichain Sepolia; lowering the cap automatically cancels any excess bids that entered during that window.
- Each `onLimitSet` callback cancels up to 8 open bids per transaction to stay safely under callback gas limits; anyone can call `enforce(market)` to continue clearing remaining excess bids.

## License

MIT
