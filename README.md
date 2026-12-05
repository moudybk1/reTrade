# reTrade

reTrade keeps one long exposure cap for several trading bots at once and enforces it onchain through [Reactive Network](https://reactive.network). The cap is set on Base Sepolia, Reactive relays it, and a guard contract on Unichain Sepolia applies it to every order in about two seconds. No keeper or server sits in the enforcement path.

Live: [retradex.xyz](https://retradex.xyz) (landing page) and [app.retradex.xyz](https://app.retradex.xyz) (trading terminal).

Demo video: [youtube.com/watch?v=5Iy9GPApROM](https://www.youtube.com/watch?v=5Iy9GPApROM)

Built for the Reactive Omni Buildathon, *Every Second Counts* track. Testnet pilot, unaudited, not financial advice.

![reTrade terminal: shared cap bar, live chart with the bots' resting bids, order book and order ticket](docs/assets/terminal.jpg)

## The problem

Trading desks often run a market maker, a TWAP and an AI agent on the same account. Each bot can respect its own limit while the three of them together still build more long exposure than the trader wants. The usual fix is an offchain risk server, and when that server or the AI governor goes down, nothing enforces the shared limit.

reTrade enforces one rule onchain for all bots combined:

```text
filled + open <= maxLongCap
```

## How it works

```mermaid
flowchart LR
  subgraph Base["Base Sepolia (cap origin)"]
    REG[LimitRegistry]
  end
  subgraph Lasna["Reactive Lasna (relay)"]
    RX[ExposureReactive]
  end
  subgraph Uni["Unichain Sepolia (execution and enforcement)"]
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

1. **The trader sets a cap on Base Sepolia.** `LimitRegistry.setLimit(market, maxLong)` emits `LimitSet`. `ExposureReactive` on Reactive Lasna picks it up and calls `ExposureGuard.onLimitSet()` on Unichain Sepolia, about 2 s later.
2. **A bot places a bid on Unichain Sepolia.** `ExposureGuard.placeBid()` computes `room = limit - filled - open`, trims the order to the room left, reserves it and forwards it to `DemoVenue` in the same transaction. With no room left it emits `Rejected` and does not revert.
3. **The venue reports fills and cancels.** `DemoVenue` knows nothing about the guard and only emits `OrderFilled` and `OrderCancelled`. Reactive turns those logs into `onFill()` and `onCancel()` callbacks to the guard.
4. **Lowering the cap cancels bids.** When a new cap is below current exposure, `onLimitSet()` cancels the newest open bids until `filled + open <= limit`. No runner, indexer or frontend is involved.

Until a fill callback lands, the filled size stays reserved as `open`. A slow network can only make enforcement stricter.

### Why every second counts

Between a cap change and its enforcement, bots keep trading against the old cap. The table compares that window across three designs, assuming bots add 5 qty per second.

| Design | Median enforcement | Exposure added meanwhile | Trust model |
| --- | --- | --- | --- |
| **reTrade on Reactive** (Base 200 ms, Lasna ~1 s, Unichain 1 s) | **~2 s** (3 s wall clock) | **~10 qty** | Onchain, no keeper |
| Offchain polling keeper or cron | ~32 s | ~160 qty | Central server, fails when offline |
| Standard cross-chain bridge | ~300 s | ~1,500 qty | Minutes of lag |

The cap stays enforced with the frontend, the indexer and every bot offline, because the venue never calls the guard and Reactive watches its events directly.

### Uniswap v4 delta neutral extension

`UniswapDeltaReactive` subscribes to Uniswap v4 `PoolManager.Swap` events on Unichain Sepolia. When a swap moves the LP tick past `minTickDelta`, it calls `DeltaNeutralVault.onUniswapSwap()`. The vault recomputes the LP's base inventory from the pool's `sqrtPriceX96` with concentrated liquidity math. Once net delta drifts past the band, it resizes the target perp short so net delta returns to 0: the short grows when the price falls and is bought back when it rises.

Because the hedge is a short, it reduces long exposure and sits outside the guard's long cap. The vault records the target short and every hedge trade (`DeltaRebalanced`) and places no orders itself.

On testnet the vault watches a demo ETH/USDC pool on the canonical PoolManager, created by `DemoPoolSwapper` with no liquidity. Its price moves only on `npm run delta:move`, through a real `PoolManager.Swap`, so Reactive is billed per move (~0.015 lREACT) and not per market swap. A busy pool with ~180 swaps an hour would cost ~1 lREACT an hour. Measured live: Swap on Unichain, Lasna, vault callback in 3.9 s and 4.5 s.

## Deployed contracts

| Contract | Chain | Address |
| --- | --- | --- |
| `LimitRegistry` | Base Sepolia (`84532`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.basescan.org/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `ExposureReactive` | Reactive Lasna (`5318007`) | [`0x33004cfeba63bd467531a360f5ffb995ea250d92`](https://lasna.reactscan.net/address/0x33004cfeba63bd467531a360f5ffb995ea250d92) |
| `ExposureGuard` | Unichain Sepolia (`1301`) | [`0x36fcdb1f36be4c7f010c62397480f0fde2f067e3`](https://sepolia.uniscan.xyz/address/0x36fcdb1f36be4c7f010c62397480f0fde2f067e3) |
| `DemoVenue` | Unichain Sepolia (`1301`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://sepolia.uniscan.xyz/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `DeltaNeutralVault` | Unichain Sepolia (`1301`) | [`0x3d19c9cba454fc91a087c176ad3e31536f0be0e4`](https://sepolia.uniscan.xyz/address/0x3d19c9cba454fc91a087c176ad3e31536f0be0e4) |
| `UniswapDeltaReactive` | Reactive Lasna (`5318007`) | [`0x0a36356d793cb77647890ab43e94e19d49f85c77`](https://lasna.reactscan.net/address/0x0a36356d793cb77647890ab43e94e19d49f85c77) |
| `DemoPoolSwapper` (demo ETH/USDC pool `0xc31287…443c`) | Unichain Sepolia (`1301`) | [`0xd500b663587ad3147f5d89bacdaafa2f22a07856`](https://sepolia.uniscan.xyz/address/0xd500b663587ad3147f5d89bacdaafa2f22a07856) |
| Uniswap v4 `PoolManager` | Unichain Sepolia (`1301`) | [`0x00b036b58a818b1bc34d502d3fe730db729e62ac`](https://sepolia.uniscan.xyz/address/0x00b036b58a818b1bc34d502d3fe730db729e62ac) |
| Uniswap v4 `PoolManager` | Base Sepolia (`84532`) | [`0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`](https://sepolia.basescan.org/address/0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408) |

Sources are verified on Blockscout (Base Sepolia, Unichain Sepolia) and Sourcify (Lasna). Re-run with `bash contracts/script/verify.sh`, and set `ETHERSCAN_API_KEY` to also verify on Basescan and Uniscan. Addresses and deploy blocks live in [`deployments.json`](deployments.json).

Markets: `BTC-PERP`, `ETH-PERP` and `SOL-PERP`, each with its own exposure book. The delta pair came later, added with `npm run deploy -- --delta-only --demo-pool` without touching the core contracts. Its ETH-PERP position is $100k, ±10% around $1,413.85, with a 1% drift band (`npm run delta:configure`).

## Proof and latency

[`LOOP.md`](LOOP.md) lists the transaction hashes of every step of the 9-step acceptance scenario (`npm run demo`): the origin transaction, the Reactive Lasna transaction and the Unichain callback, across the limit, fill and cancel paths.

Latency is the callback block timestamp minus the origin block timestamp, at 1 s resolution, over 40+ live testnet loops:

| Path | Median | p95 | Max |
| --- | --- | --- | --- |
| Limit (Base Sepolia, Lasna, Unichain Sepolia) | ~2 s (3.0 s wall clock) | ~3 s | ~5 s |
| Fill (Unichain Sepolia, Lasna, Unichain Sepolia) | ~2 s (3.5 s wall clock) | ~3 s | ~3 s |
| Cancel (Unichain Sepolia, Lasna, Unichain Sepolia) | ~2 s (3.4 s wall clock) | ~2 s | ~2 s |

Current numbers are on [app.retradex.xyz/loop](https://app.retradex.xyz/loop) and at [`/api/v1/stats/latency`](https://app.retradex.xyz/api/v1/stats/latency). Measure again with `npm run latency -- --path limit|fill|cancel --count 10`.

## The web app

- **Terminal (`/trade`).** The shared cap bar, a TradingView chart and order book (Hyperliquid reference data, offchain) with the bots' resting bids drawn on the chart, an exposure history chart, and an order ticket that previews accept, trim or reject before you sign. Tabs cover open orders, order history, guard decisions, cross-chain proofs, cap history and Smart Money.
- **Smart Money.** `/api/nansen` reads Nansen's Hyperliquid smart money perp trades for BTC, ETH and SOL, classifies them as buying (open or add long, reduce or close short) or selling, and suggests either an Agentic bid or a lower cap. Results are cached for 15 minutes and a manual refresh waits at least 60 s, to save credits. The Agentic bot in `runner/run.ts` reads the same endpoint at most once an hour.
- **Delta (`/delta`).** A simulator that follows the vault's rules: the LP delta curve across `[Pa, Pb]`, a swap shock that resizes the short only past the drift band, hedged against unhedged P&L, and the vault's real hedge trades from `/api/v1/delta/rebalances`.
- **Proof (`/loop`).** The 3-hop transaction ledger, the risk window comparison, a latency histogram and the deployed addresses. It falls back to the `LOOP.md` snapshot when the indexer is offline.
- **Risk Cap (`/limit`) and History (`/history`).** Cap governance with its propagation steps, and every guard decision with the cap, filled and open math at that block.

## Run it

Requires Node.js 22.18+ and Foundry.

```bash
git submodule update --init --recursive
npm install
npm run build:contracts
npm run test:contracts
```

### Local mode (no testnet funds)

Three Anvil nodes with the real chain IDs and a local Reactive relay (`contracts/test/mocks/MockSystem.sol`, `runner/local.ts`):

```bash
npm run local                                  # terminal 1: chains, deploy, relay
LOCAL=1 npm run demo                           # terminal 2: 9-step scenario -> LOOP.local.md
LOCAL=1 npm run indexer                        # terminal 2: read-only API on :4000
cd web && npm install && LOCAL=1 npm run dev   # terminal 3: web app on :3000
LOCAL=1 npm run runner                         # optional: the three bots
LOCAL=1 npm run taker -- --auto                # optional: fill resting bids
```

### Testnets

1. Copy `.env.example` to `.env` and fill in fresh testnet keys. Never use mainnet keys.
2. Fund the deployer on Base Sepolia (ETH), Unichain Sepolia (ETH) and Reactive Lasna (`lREACT`, from the Base Sepolia faucet `0x2afaFD298b23b62760711756088F75B7409f5967`). Give the operator and the taker a little ETH on Unichain Sepolia.
3. Check, deploy and run:

```bash
npm run check:testnet                          # .env, RPC chain IDs and balances
npm run deploy                                 # 4 contracts -> deployments.json
npm run demo                                   # 9-step scenario -> LOOP.md
npm run indexer                                # event sync + REST API on :4000
npm run build:web && cd web && npm run start   # web app on :3000
```

| Command | What it does |
| --- | --- |
| `npm run check:testnet` | Checks `.env`, RPC connectivity and ETH / lREACT balances |
| `npm run deploy` | Deploys the 4 contracts, predicting the Lasna address from the deployer nonce |
| `npm run deploy -- --with-delta` | Also deploys `DeltaNeutralVault` (Unichain) and `UniswapDeltaReactive` (Lasna). Optional `UNISWAP_V4_POOL_MANAGER`, `UNISWAP_V4_POOL_ID` |
| `npm run deploy -- --delta-only [--demo-pool]` | Adds only the delta pair to an existing deployment. `--demo-pool` also creates the demo ETH/USDC pool at the live ETH price. `DELTA_VAULT_FUND_ETH` and `DELTA_REACTIVE_FUND_REACT` set the funding |
| `npm run delta:configure -- --market ETH-PERP --capital 100000 --range 10 --band 1` | Registers the LP position around the pool price and opens the matching short (owner) |
| `npm run delta:move -- --shock=-3` (or `--price 1450`, `--mark`) | Moves the demo pool with one real v4 Swap and prints the vault's callback (owner) |
| `bash contracts/script/verify.sh` | Verifies sources on Blockscout and Sourcify (Basescan and Uniscan with `ETHERSCAN_API_KEY`) |
| `npm run demo` | Runs the 9-step acceptance scenario and writes `LOOP.md` |
| `npm run runner` | Runs the market maker, TWAP and Agentic bots through the guard |
| `npm run taker -- --order <id> --qty <n>` | Fills a live order on `DemoVenue` (`--auto` keeps filling) |
| `npm run latency -- --path limit\|fill\|cancel --count 10` | Measures Reactive callback latency |
| `npm run indexer` | Syncs events from the 3 chains into SQLite and serves the REST API |
| `npm run nansen:key` | Saves the Nansen API key to `.env`, and on the server when `DEPLOY_SSH` is set |
| `npm run build:web` / `npm run web` | Builds or serves the web app |
| `npm run typecheck` | Typechecks the scripts and the web app |

### Production

Production runs on one VPS from a git clone in `/opt/retrade`, with the landing page at [retradex.xyz](https://retradex.xyz) and the app at [app.retradex.xyz](https://app.retradex.xyz). Both hosts serve the same Next.js build, and `web/proxy.ts` splits them by host when `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_APP_URL` are set. Merging to `main` does not deploy. To ship `main`, run on the VPS:

```bash
cd /opt/retrade && git pull origin main && bash deploy/deploy-vps.sh
```

The script installs dependencies, builds the web app, syncs the systemd units, restarts the services and prints their health.

| Piece | Where |
| --- | --- |
| Web (Next.js) | systemd `retrade-web`, `127.0.0.1:3400` |
| Indexer API | systemd `retrade-indexer`, `127.0.0.1:4400` |
| Demo bots | systemd `retrade-runner`, only when `OPERATOR_PRIVATE_KEY` is in `.env`: BTC-PERP, one tick a minute, the market maker re-quotes and TWAP re-prices slices the price fell through after a 0.5% move, 0.15 lREACT kept for live demos |
| Reverse proxy | Caddy, `/etc/caddy/Caddyfile` (copy in `deploy/Caddyfile`). `/api/v1/*` goes to the indexer, the rest to the web app |
| Node.js | `/opt/node22/bin` (not on the default `PATH`) |
| Secrets and public URLs | `/opt/retrade/.env`, never committed |
| Logs | `journalctl -u retrade-web -u retrade-indexer -u retrade-runner -f` |
| Health | [`/api/v1/health`](https://app.retradex.xyz/api/v1/health) |

## Repository layout

```text
contracts/   Solidity contracts, Foundry tests and deploy scripts
runner/      Guard client, 9-step demo, bots, taker, latency benchmark, local relay
indexer/     Event sync for the 3 chains, SQLite read model, read-only Hono API
web/         Next.js landing page and trading terminal
shared/      Chain definitions, markets and contract ABIs
deploy/      systemd units, Caddyfile and the deploy script
docs/        Specs: architecture, PRD, user flows, UI, API, database, security
```

## Tests

`npm run test:contracts` runs 31 Foundry tests.

- **`Guard.t.sol` (18).** Rejection before any cap is set, trimming, idempotent and out-of-order fills, newest-first cancels when the cap drops (including reaching live bids past 60 closed ones), stale nonces, callback sender checks, venue and operator cancels, market isolation, `pause` and `unpause`, owner `withdraw`, reentrancy, a 256-run fuzz of the cap invariant with callbacks in flight, Reactive payload filtering, and worst-case `onLimitSet` gas (~370k against the 1,000,000 callback limit).
- **`DeltaNeutral.t.sol` (11).** The position starts fully hedged, LP delta matches the exact concentrated liquidity inventory, a price drop grows the short and a rise buys it back, out-of-range moves, no trades inside the band, a residual long target that never flips the hedge, re-pointing a market to another pool, noise and foreign pools filtered, owner-only setters, callback sender checks, and a 256-run fuzz.
- **`DemoPoolSwapper.fork.t.sol` (2).** Against the real Uniswap v4 PoolManager on a fork: the demo pool is created, each move emits a real `Swap` at the target price, and that Swap drives `UniswapDeltaReactive` and `DeltaNeutralVault`. Runs when `UNICHAIN_SEPOLIA_RPC` is set and is skipped otherwise.

## Limitations

- Testnet pilot, contracts unaudited.
- Long side only, and one trader per `ExposureGuard`.
- The guard never sells filled positions. Lowering the cap below `filled` cancels open bids and rejects new buys, and leaves existing fills alone.
- A cap change takes about 2 s to reach Unichain. Bids that land in that window are cancelled once the new cap arrives.
- One `onLimitSet` callback cancels at most 8 bids to stay under the callback gas limit. Anyone can call `enforce(market)` to cancel the rest.

## License

[MIT](LICENSE)
