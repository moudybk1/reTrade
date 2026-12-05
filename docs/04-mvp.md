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

`runner/demo.ts` runs these steps on the testnets, checks the guard's `books(market)` after each one and writes every transaction hash to [`LOOP.md`](../LOOP.md).

0. **Deployed**: no cap yet, so limit, filled and open are all `0`.
1. **Fail closed**: Agentic asks for 10 before any cap exists → `Rejected`, and nothing reaches `DemoVenue`.
2. **First cap**: the trader calls `setLimit(100)` on Base Sepolia and Reactive delivers `onLimitSet` on Unichain Sepolia (`LimitApplied`, limit 100).
3. **Fill through Reactive**: Agentic places 70 and the taker fills it, so `onFill` moves it from open to filled (filled 70, room 30).
4. **Second strategy**: the market maker places 20 (open 20, room 10).
5. **Trim**: TWAP asks for 25 with 10 left → `Reserved(requested = 25, accepted = 10)`, room 0.
6. **Second fill**: the taker fills the market maker's 20 (filled 90, open 10).
7. **Cap lowered with the runner off**: `setLimit(80)` makes the callback cancel the TWAP bid (`Released`, reason 2). Filled stays at 90, above the cap, because the guard never sells.
8. **Venue cancel**: after `setLimit(120)` the market maker places 20 and the venue admin calls `venueCancel`, so Reactive delivers `onCancel` (`Released`, reason 3) and room goes back to 30.
