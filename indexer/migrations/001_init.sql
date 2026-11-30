-- Schema from docs/09-database.md. The database is a read copy: delete the file and the
-- indexer rebuilds it from chain events.
--
-- Two notes on top of the doc:
--   raw_logs.applied  marks logs already folded into the derived tables. A log whose origin
--                     leg has not been indexed yet (other chain) waits a cycle instead of failing.
--   decisions         for 'released' rows `accepted` holds the freed quantity; for 'fill' rows
--                     `requested` is the order size and `accepted` the cumulative filled total.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,                    -- deployedAt: which deployment this copy describes
  value TEXT NOT NULL
);

CREATE TABLE chains (
  chain_id     INTEGER PRIMARY KEY,          -- 84532, 5318007, 1301
  name         TEXT NOT NULL,
  explorer_url TEXT NOT NULL
);

CREATE TABLE contracts (
  name         TEXT PRIMARY KEY,             -- registry | venue | guard | reactive
  chain_id     INTEGER NOT NULL REFERENCES chains(chain_id),
  address      TEXT NOT NULL,
  deploy_block INTEGER NOT NULL,
  deploy_tx    TEXT NOT NULL
);

CREATE TABLE markets (
  market_id TEXT PRIMARY KEY,                -- bytes32 hex
  symbol    TEXT NOT NULL UNIQUE             -- BTC-PERP
);

CREATE TABLE sync_cursors (
  contract   TEXT PRIMARY KEY REFERENCES contracts(name),
  last_block INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE raw_logs (
  chain_id        INTEGER NOT NULL REFERENCES chains(chain_id),
  tx_hash         TEXT NOT NULL,
  log_index       INTEGER NOT NULL,
  block_number    INTEGER NOT NULL,
  block_timestamp INTEGER NOT NULL,
  contract        TEXT NOT NULL REFERENCES contracts(name),
  event_name      TEXT NOT NULL,
  args_json       TEXT NOT NULL,
  applied         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chain_id, tx_hash, log_index)
);
CREATE INDEX raw_logs_event ON raw_logs (event_name, block_timestamp);
CREATE INDEX raw_logs_pending ON raw_logs (applied, chain_id, block_number, log_index);

CREATE TABLE limits (
  market_id   TEXT NOT NULL REFERENCES markets(market_id),
  nonce       INTEGER NOT NULL,
  trader      TEXT NOT NULL,
  max_long    TEXT NOT NULL,
  origin_tx   TEXT NOT NULL,
  origin_ts   INTEGER NOT NULL,
  applied_tx  TEXT,                          -- NULL until LimitApplied
  applied_ts  INTEGER,
  PRIMARY KEY (market_id, nonce)
);

CREATE TABLE orders (
  order_id       INTEGER PRIMARY KEY,        -- id on DemoVenue
  market_id      TEXT NOT NULL REFERENCES markets(market_id),
  strategy       INTEGER NOT NULL CHECK (strategy IN (1, 2, 3)),
  price          TEXT NOT NULL,
  requested      TEXT NOT NULL,
  accepted       TEXT NOT NULL,
  filled         TEXT NOT NULL DEFAULT '0',
  status         TEXT NOT NULL CHECK (status IN ('live', 'filled', 'released')),
  release_reason INTEGER CHECK (release_reason IN (1, 2, 3)),
  placed_tx      TEXT NOT NULL,
  placed_ts      INTEGER NOT NULL,
  closed_ts      INTEGER
);
CREATE INDEX orders_market_status ON orders (market_id, status);

CREATE TABLE decisions (
  id               TEXT PRIMARY KEY,         -- chain_id:tx_hash:log_index
  market_id        TEXT NOT NULL REFERENCES markets(market_id),
  order_id         INTEGER REFERENCES orders(order_id),
  strategy         INTEGER CHECK (strategy IN (1, 2, 3)),
  type             TEXT NOT NULL CHECK (type IN
                     ('reserved', 'trimmed', 'rejected', 'released', 'fill', 'limit')),
  requested        TEXT,
  accepted         TEXT,
  limit_at         TEXT,                     -- guard state when the decision was made
  filled_at        TEXT,
  open_at          TEXT,
  remaining_before TEXT,
  release_reason   INTEGER,
  tx_hash          TEXT NOT NULL,
  ts               INTEGER NOT NULL
);
CREATE INDEX decisions_market_ts ON decisions (market_id, ts DESC);
CREATE INDEX decisions_type ON decisions (type, ts DESC);

CREATE TABLE loops (
  id            TEXT PRIMARY KEY,            -- kind:ref:value
  kind          TEXT NOT NULL CHECK (kind IN ('limit', 'fill', 'cancel')),
  ref           TEXT NOT NULL,               -- market_id or order_id
  value         TEXT NOT NULL,               -- nonce or filled total
  origin_chain  INTEGER NOT NULL,
  origin_tx     TEXT NOT NULL,
  origin_ts     INTEGER NOT NULL,
  reactive_tx   TEXT,
  reactive_ts   INTEGER,
  callback_tx   TEXT,
  callback_ts   INTEGER,
  latency_sec   INTEGER,                     -- callback_ts - origin_ts
  status        TEXT NOT NULL CHECK (status IN ('pending', 'complete', 'stale'))
);
CREATE INDEX loops_kind_ts ON loops (kind, origin_ts DESC);
CREATE INDEX loops_status ON loops (status);

CREATE TABLE exposure (
  market_id    TEXT PRIMARY KEY REFERENCES markets(market_id),
  limit_value  TEXT NOT NULL,
  limit_nonce  INTEGER NOT NULL,
  filled       TEXT NOT NULL,
  open         TEXT NOT NULL,
  as_of_block  INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
