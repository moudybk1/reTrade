# MVP & Acceptance Criteria

The MVP proves that a cross-chain exposure cap is enforced strictly onchain through Reactive Network with reproducible transaction hashes and measured callback latency.

## Scope by Priority

| Priority | Deliverable | Purpose |
| --- | --- | --- |
| P0 (Core) | Four Solidity contracts (`LimitRegistry`, `DemoVenue`, `ExposureGuard`, `ExposureReactive`), Foundry test suite (31 tests: 18 guard, 11 delta neutral, 2 fork tests against the live PoolManager), live 3-chain deployment | Proves autonomous Reactive enforcement without any keeper |
| P0 (Core) | `runner/demo.ts` + `LOOP.md` + `runner/latency.ts` | Generates verifiable 3-hop tx hashes and latency benchmarks (~2 s median) |
| P1 (Product) | 3-strategy bot runner (`MM`, `TWAP`, `Agentic`), SQLite indexer + REST API | Demonstrates continuous multi-strategy shared cap enforcement |
| P1 (Product) | Web trading terminal (`Terminal`, `Delta`, `Risk Cap`, `Proof`, `History`) with TradingView charts and live L2 depth | Lets a visitor run the whole cross-chain risk workflow in the browser |

## 9-Step Acceptance Scenario (`npm run demo`)

1. **Fail-Closed Before Cap**: Strategy places a bid while cap is `0` → `Rejected`, nothing reaches `DemoVenue`.
2. **Initial Cap Publish**: Trader calls `setLimit(BTC-PERP, 100)` on Base Sepolia → Reactive delivers `onLimitSet` on Unichain Sepolia (`LimitApplied`, `limit = 100`).
3. **Full Acceptance**: Market Maker places bid for `40` → `Reserved(accepted = 40)`, `open = 40`, `room = 60`.
4. **Multi-Strategy Stacking**: TWAP places bid for `40` → `Reserved(accepted = 40)`, `open = 80`, `room = 20`.
5. **Automatic Trimming**: Agentic requests `50` while only `20` room remains → `Reserved(requested = 50, accepted = 20)`, `open = 100`, `room = 0`.
6. **Zero-Room Rejection**: Strategy requests `10` at `room = 0` → `Rejected`, zero orders added to venue.
7. **Reactive Fill Settlement**: Taker fills `40` on `DemoVenue` → Reactive delivers `onFill` → `filled = 40`, `open = 60`, `room = 0`.
8. **Cap Lowering & Auto-Cancel**: Trader lowers cap to `70` on Base Sepolia → Reactive delivers `onLimitSet` → guard automatically cancels newest bids until `filled + open <= 70`.
9. **Venue Cancel Callback**: Venue cancels a resting bid → Reactive delivers `onCancel` → reserved room is freed automatically.
