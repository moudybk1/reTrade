# Database & Read Model

The canonical source of truth for **reTrade** is on-chain contract storage. The SQLite database (`indexer/data.sqlite`) is a disposable read projection that can be deleted and rebuilt deterministically from chain logs at any time.

## On-Chain Storage (Canonical Source of Truth)

| Contract | Storage Slot | Fields |
| --- | --- | --- |
| `LimitRegistry` | `limits[trader][market]` | `maxLong`, `nonce`, `updatedAt` |
| `DemoVenue` | `orders[orderId]`, `nextOrderId` | `maker`, `market`, `price`, `qty`, `filled`, `open` |
| `ExposureGuard` | `books[market]` | `limit`, `limitNonce`, `filled`, `open` |
| `ExposureGuard` | `reservations[orderId]` | `market`, `strategy`, `reserved`, `filledSeen`, `live` |
| `ExposureGuard` | `_liveTail`, `_prevLive`, `_nextLive` | O(1) per-market doubly-linked list of active orders |

## SQLite Tables (`indexer/migrations/001_init.sql`, `002_delta_rebalances.sql`)

Migrations run in order from `indexer/db.ts`, tracked with `PRAGMA user_version`.

0. **`meta`** (`key` TEXT PRIMARY KEY, `value` TEXT): holds `deployedAt` from `deployments.json`. When it differs from the current deployment on startup, `indexer/db.ts` deletes the database file and rebuilds it from the new deploy blocks.
1. **`chains`**: Static metadata for Base Sepolia (`84532`), Unichain Sepolia (`1301`), and Reactive Lasna (`5318007`).
2. **`contracts`**: Deployed contract names, chain IDs, addresses, deploy blocks, and deploy transaction hashes loaded from `deployments.json`.
3. **`markets`**: Market IDs (`keccak256(symbol)`) and human symbols (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`).
4. **`sync_cursors`**: Last synced block height and timestamp per contract (`LOG_CHUNK` default `500` blocks per `eth_getLogs` page).
5. **`raw_logs`**: Immutable append-only log archive keyed by `(chain_id, tx_hash, log_index)`.
6. **`exposure`**: Current materialized `(limit_value, limit_nonce, filled, open, as_of_block)` per market.
7. **`limits`**: History of every `LimitSet` on Base Sepolia paired with its Unichain `LimitApplied` callback. Columns: `market_id`, `nonce` (primary key `(market_id, nonce)`), `trader`, `max_long` (string), `origin_tx`, `origin_ts`, `applied_tx` and `applied_ts` (NULL until `LimitApplied`). Latency is `applied_ts - origin_ts`.
8. **`orders`**: Full lifecycle of every `DemoVenue` order (`live`, `filled`, `released`) with `requested`, `accepted`, `filled`, and `release_reason`.
9. **`decisions`**: Auditable feed of every `Reserved`, `Rejected`, `Released`, `FillApplied`, and `LimitApplied` event with pre-decision exposure snapshots (`limit_at`, `filled_at`, `open_at`, `remaining_before`).
10. **`loops`**: Cross-chain 3-hop correlation table joining `origin_tx` → `reactive_tx` → `callback_tx` for `limit`, `fill`, and `cancel` paths.
11. **`delta_rebalances`** (`002_delta_rebalances.sql`): Stores `DeltaRebalanced` events emitted by `DeltaNeutralVault` on Unichain Sepolia after Uniswap v4 `PoolManager.Swap` callbacks Columns: `id` (`tx_hash:log_index`, primary key), `market_id`, `pool_id`, `tick`, `spot_delta`, `prev_hedge`, `new_hedge` (strings), `origin_ts`, `applied_ts`, `latency_sec`, `tx_hash`; index on `applied_ts DESC`. Only filled when `deployments.json` has a `delta.vault` entry, which the current testnet deployment does not, so this table is empty in production.

## Event-to-Table Mapping

Implemented exclusively in [`indexer/sync.ts`](../indexer/sync.ts):
- **`LimitSet` (Base)** → inserts into `limits` (`pending`) and creates a `limit` loop (`origin_tx`).
- **`Callback` (Lasna)** → attaches `reactive_tx` to the matching `limit`, `fill`, or `cancel` loop by decoding payload selector & arguments.
- **`LimitApplied` (Unichain)** → updates `exposure.limit_value` & `limit_nonce`, marks `limits` row `applied`, completes the `limit` loop with `latency_sec`, and appends a `limit` decision.
- **`Reserved` / `Rejected` / `Released` / `FillApplied` (Unichain)** → updates `orders`, `exposure`, `decisions`, and settles matching `fill` / `cancel` loops.
- **`OrderFilled` / `OrderCancelled` (DemoVenue)** → opens pending `fill` / `cancel` loops waiting for Reactive settlement.
