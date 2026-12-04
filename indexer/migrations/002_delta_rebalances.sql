-- Optional Uniswap v4 DeltaNeutralVault rebalance projection (auto-populated when `deployments.json` includes `delta.vault`).
CREATE TABLE IF NOT EXISTS delta_rebalances (
  id          TEXT PRIMARY KEY,              -- tx_hash:log_index
  market_id   TEXT NOT NULL REFERENCES markets(market_id),
  pool_id     TEXT NOT NULL,
  tick        INTEGER NOT NULL,
  spot_delta  TEXT NOT NULL,
  prev_hedge  TEXT NOT NULL,
  new_hedge   TEXT NOT NULL,
  origin_ts   INTEGER NOT NULL,
  applied_ts  INTEGER NOT NULL,
  latency_sec INTEGER NOT NULL,
  tx_hash     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS delta_rebalances_ts ON delta_rebalances (applied_ts DESC);
