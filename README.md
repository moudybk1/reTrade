# Monday Guard

One long limit shared by three trading strategies, enforced on-chain through Reactive Omni.
No keeper, no server in the enforcement path.

**Testnet pilot. Unaudited. Not financial advice.**

Built for the Reactive Omni Buildathon, track *Every Second Counts*.

## The problem

Monday runs a market maker, a TWAP and Agentic Trade on the same account. Each has its own limit,
so all three can add to the same position and the total goes past what the trader wanted, even
though every strategy obeys its own limit. The guards Monday has today (risk gate, AI governor)
run on a server: when the server is down, nothing enforces the total.

Guard is one rule on-chain: `filled + open <= limit`, for all three strategies together.

## How it works

```mermaid
flowchart LR
  subgraph Base["Base Sepolia (limit is set)"]
    REG[LimitRegistry]
  end
  subgraph Lasna["Reactive Lasna (no keeper)"]
    RX[ExposureReactive]
  end
  subgraph Uni["Unichain Sepolia (orders execute)"]
    VEN[DemoVenue]
    GRD[ExposureGuard]
  end
  TRADER[Trader] --> REG
  REG -- LimitSet --> RX
  VEN -- OrderFilled / OrderCancelled --> RX
  RX -- callback --> GRD
  GRD -- order --> VEN
  RUNNER[Runner: three strategies] --> GRD
```

1. **Set the limit.** The trader calls `LimitRegistry.setLimit()` on Base Sepolia. Reactive picks up
   `LimitSet` and calls `ExposureGuard.onLimitSet()` on Unichain Sepolia.
2. **Place an order.** A strategy calls `ExposureGuard.placeBid()`. The guard computes
   `room = limit - filled - open`, trims the order to the room, reserves it and places it on the
   venue in the same transaction. No room means `Rejected`, not a revert.
3. **Fills and cancels.** The venue knows nothing about the guard; it only emits events. Reactive
   turns `OrderFilled` and `OrderCancelled` into `onFill()` / `onCancel()` callbacks.
4. **Limit lowered.** Inside `onLimitSet()` the guard cancels the newest bids until
   `filled + open <= limit`. This needs no runner, indexer or web.

Until a fill callback lands, that size still counts as open, so a late callback can only make the
guard stricter, never looser.

### Why Reactive

- The venue does not call the guard. Something has to watch its events; Reactive does, with no keeper.
- The limit is set on one chain and enforced on another.
- The limit keeps holding when the Monday server, the runner and the AI governor are all off.

## Contracts

| Contract | Chain | Address |
| --- | --- | --- |
| `LimitRegistry` | Base Sepolia (84532) | _not deployed yet_ |
| `ExposureReactive` | Reactive Lasna (5318007) | _not deployed yet_ |
| `ExposureGuard` | Unichain Sepolia (1301) | _not deployed yet_ |
| `DemoVenue` | Unichain Sepolia (1301) | _not deployed yet_ |

After `npm run deploy` the addresses are in `deployments.json`. Fill this table from that file.

## One full loop

Transaction hashes for every step of the acceptance scenario are written to [`LOOP.md`](LOOP.md) by
`npm run demo` (origin event, reactive transaction, callback, for the limit, fill and cancel paths).
_`LOOP.md` does not exist yet: it is produced by the first testnet run._

## Latency

Latency of one loop is the guard event's timestamp minus the origin event's timestamp. Both are
on-chain; block timestamps have one second resolution, so read these as "about N seconds".

| Path | Loops | Median | Max |
| --- | --- | --- | --- |
| Limit (Base Sepolia to Unichain Sepolia) | _not measured yet_ | | |
| Fill (Unichain Sepolia to Unichain Sepolia) | _not measured yet_ | | |

Measure with `npm run latency -- --path limit --count 10` and `--path fill`.

## Run it

Needs Node 22.18+ and Foundry.

```bash
git submodule update --init --recursive
npm install
npm run build:contracts
npm run test:contracts
```

### Locally, no testnet funds

Three anvil nodes with the real chain ids, plus a small relay that plays the Reactive network
(`contracts/test/mocks/MockSystem.sol`, `runner/local.ts`). Everything else is the same code that
runs on testnet.

```bash
npm run local                      # terminal 1: chains, deploy, relay
LOCAL=1 npm run demo               # terminal 2: the 9-step scenario, writes LOOP.local.md
LOCAL=1 npm run indexer            # terminal 2: API on :4000
cd web && npm install && LOCAL=1 npm run dev   # terminal 3: web on :3000
LOCAL=1 npm run runner             # optional: three strategies through the guard
LOCAL=1 npm run taker -- --auto    # optional: a taker filling their bids
```

`npm run local` starts from empty chains every time. After restarting it, restart the indexer too
(it notices the new deployment and rebuilds its database) and the web dev server.

### On testnet

1. Copy `.env.example` to `.env`. Use a fresh testnet wallet: nothing from a mainnet setup.
2. Fund the deployer with ETH on Base Sepolia and Unichain Sepolia, and with lREACT on Lasna
   (send testnet ETH to the faucet contract `0x2afaFD298b23b62760711756088F75B7409f5967` on Base
   Sepolia with `request(address)`; 1 ETH gives 100 lREACT). Fund the operator and taker with a
   little ETH on Unichain Sepolia.
3. Deploy, then run the scenario:

```bash
npm run deploy     # writes deployments.json; do not send other Lasna txs from the deployer meanwhile
npm run demo       # writes LOOP.md
npm run latency -- --path limit --count 10
npm run latency -- --path fill --count 10
npm run indexer
cd web && npm run dev
```

The deploy order solves a circular dependency (the guard needs the reactive address and the
reactive needs the guard address) by predicting the reactive address from the deployer's nonce on
Lasna. The script stops if the two do not match.

| Command | What it does |
| --- | --- |
| `npm run demo` | Acceptance scenario from `docs/04-mvp.md`, checks guard state after each step, writes `LOOP.md` |
| `npm run runner` | Three strategies through the guard, continuously |
| `npm run taker -- --order <id> --qty <n>` | Fills one order (`--auto` keeps filling) |
| `npm run latency -- --path limit\|fill --count 10` | Repeated loops, prints median and max |
| `npm run indexer` | Reads events from three chains into SQLite, serves the REST API |

## Repository

```text
contracts/   LimitRegistry, DemoVenue, ExposureGuard, ExposureReactive, tests, deploy script
runner/      guard client, demo scenario, three strategies, taker, latency, local relay
indexer/     event reader for three chains, SQLite, read-only REST API
web/         Overview, Limit, History, Loop
shared/      chain config and ABIs used by runner and indexer
docs/        specification this was built from (Indonesian)
```

The indexer, runner and web sit outside the chain and may all be switched off. The database is a
read copy: delete the file and the indexer rebuilds it from events.

Tests cover: rejection before any limit, trimming, idempotent and reordered fills, limit lowering
(newest first), stale nonces, callback authentication, venue cancels, a fuzzed invariant with
callbacks still in flight, reactive payloads and dedup, and worst-case gas of the limit callback
(about 562,000 gas for 60 scanned and 8 cancelled, against a 1,000,000 callback gas limit).

## What existed before the event

Monday (the trading terminal, analytics and AI governor) is earlier work. Everything in this
repository was written during the event.

- The web's design tokens (`web/app/globals.css`), base components (`web/components/ui.tsx`) and
  icon are copied from the Monday repository (`moudybk1/monday`, commit `525b21b`), so Guard looks
  like part of Monday.
- The three strategies in `runner/run.ts` are small stand-ins written for this repository, not
  Monday's production strategies.

Monday trades on Perpl, which runs on Monad. Monad is not supported by Reactive yet, so this pilot
uses a demo venue on Unichain Sepolia. Connecting Perpl is on the roadmap.

## Limitations

- Testnet only, unaudited.
- Long side only, one trader per guard.
- Guard never sells filled size. If the limit is lowered below what is already filled, it only
  rejects new orders.
- There is a window of a few seconds between `LimitSet` and `LimitApplied` in which the old limit
  still applies. Lowering the limit cancels bids that slipped in.
- If either contract runs out of balance, or Reactive stops, a lower limit is not applied until it
  recovers. Fills not yet reported stay counted as open, which is the strict direction.
- The limit callback cancels at most 8 bids; anyone can call `enforce(market)` to continue.
- Not built yet from the spec: SSE stream on the API, light theme, a bottom navigation bar on
  mobile, a script-src content security policy, and the P2 hardening in `docs/10-security.md`
  (`pause`, `withdraw`, minimum fill size, reentrancy guard).

## License

MIT
