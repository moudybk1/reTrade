# API Specification

**reTrade** exposes three interfaces: on-chain smart contract ABIs (the sole write surface), the read-only Indexer REST API (`:4000/api/v1`), and Next.js live market-data proxy routes (`:3000/api/*`).

## 1. Smart Contract ABIs (Write Surface)

### `LimitRegistry` (Base Sepolia `84532`)
| Signature | Access | Description |
| --- | --- | --- |
| `setLimit(bytes32 market, uint256 maxLong)` | Any caller (for `msg.sender`) | Increments monotonic nonce and emits `LimitSet` |
| `limits(address trader, bytes32 market)` | View | Returns `(maxLong, nonce, updatedAt)` |

### `ExposureGuard` (Unichain Sepolia `1301`)
| Signature | Access | Description |
| --- | --- | --- |
| `placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty)` | Owner or Operator | Computes remaining room, trims if needed, forwards to `DemoVenue`, or emits `Rejected` |
| `cancelBid(uint256 orderId)` | Owner or Operator | Cancels order on `DemoVenue` and immediately settles fills & releases open room |
| `enforce(bytes32 market)` | Permissionless | Cancels up to 8 excess newest live bids when `filled + open > limit` |
| `onLimitSet(address rvmId, bytes32 market, uint256 maxLong, uint256 nonce)` | Callback Proxy (`rvmId` verified) | Applies monotonic cap update and runs `_enforce(market)` |
| `onFill(address rvmId, uint256 orderId, uint256 filledTotal)` | Callback Proxy (`rvmId` verified) | Idempotently moves filled delta from `open` to `filled` |
| `onCancel(address rvmId, uint256 orderId, uint256 filledTotal)` | Callback Proxy (`rvmId` verified) | Settles any unseen fills and releases remaining open reservation |
| `pause()` / `unpause()` | Owner | Blocks/resumes `placeBid` while keeping callbacks and cancels active |
| `withdraw(address payable to, uint256 amount)` | Owner | Withdraws unused callback gas balance |
| `books(bytes32 market)` | View | Returns `(limit, limitNonce, filled, open)` |

### `DemoVenue` (Unichain Sepolia `1301`)
| Signature | Access | Description |
| --- | --- | --- |
| `fill(uint256 orderId, uint256 qty)` | Public (testnet taker) | Increments `filled` and emits `OrderFilled` |
| `venueCancel(uint256 orderId)` | Admin | Cancels an open order and emits `OrderCancelled` |

---

## 2. Indexer REST API (Read-Only, `http://localhost:4000/api/v1`)

All numeric contract amounts are returned as base-10 strings; timestamps are Unix seconds. Rate limit: `180 req/min` per IP.

| Endpoint | Query Params | Description |
| --- | --- | --- |
| `GET /health` | — | Indexer lag (`lagSec`), last synced block per chain, pending loops, and contract native balances |
| `GET /config` | — | Chain metadata, deployed contract addresses, active markets, and trader address |
| `GET /markets` | — | Live exposure summary (`limit`, `filled`, `open`, `remaining`, `limitStatus`, `liveOrders`) for all active markets |
| `GET /markets/:market/exposure` | — | Detailed exposure book + per-strategy breakdown (`mm`, `twap`, `agentic`) + sync metadata |
| `GET /markets/:market/limits` | `limit`, `cursor` | Paginated history of Base Sepolia `LimitSet` publications and Unichain callbacks |
| `GET /markets/:market/orders` | `status` (`live\|filled\|released`), `strategy`, `limit`, `cursor` | Paginated order list for a market |
| `GET /orders/:orderId` | — | Single order record plus its decision timeline |
| `GET /markets/:market/events` | `type`, `strategy`, `limit`, `cursor` | Paginated guard decisions (`reserved`, `trimmed`, `rejected`, `released`, `fill`, `limit`) with exposure snapshots |
| `GET /loops` | `kind` (`limit\|fill\|cancel`), `status`, `market`, `limit`, `cursor` | 3-hop cross-chain Reactive proof ledger (`origin`, `reactive`, `callback`, `latencySec`) |
| `GET /loops/:id` | — | Single 3-hop loop record |
| `GET /stats/latency` | — | Aggregate `count`, `medianSec`, `p95Sec`, and `maxSec` per Reactive path |
| `GET /delta/rebalances` | `market`, `limit`, `cursor` | Paginated `DeltaRebalanced` callback events from `DeltaNeutralVault` (Uniswap v4 delta-neutral hedges) |

---

## 3. Web Live Market-Data Routes (`http://localhost:3000/api/*`)

| Endpoint | Query Params | Description |
| --- | --- | --- |
| `GET /api/candles` | `coin` (`BTC\|ETH\|SOL`), `interval` (`1m\|5m\|15m\|1h\|4h\|1d`) | Live OHLCV candlesticks, `lastPrice`, and `changePct` proxied from Hyperliquid `candleSnapshot` |
| `GET /api/book` | `coin` (`BTC\|ETH\|SOL`) | Live top-10 L2 bids & asks with cumulative totals, `mid`, `spread`, and `spreadPct` proxied from Hyperliquid `l2Book` |
