# Security Model & Hardening

**reTrade** is an unaudited testnet pilot and must never handle mainnet funds or production private keys. The core security invariant is preserving the integrity of the shared exposure cap: no actor other than the trader can raise or loosen the cap, and no forged callback can corrupt exposure accounting.

## Protected Assets & Trust Assumptions

| Asset | Risk if Compromised | Mitigation |
| --- | --- | --- |
| Exposure cap in `ExposureGuard` | Unauthorized cap increase breaks risk protection | Only authenticated callbacks from the pinned Reactive callback proxy + deployer `rvmId` can invoke `onLimitSet` |
| `filled` & `open` counters | Artificial decrement would allow over-exposure | `onFill` uses cumulative monotonic `filledTotal`, and `onCancel` and `cancelBid` settle remaining fills before releasing open qty |
| Contract keys (owner, operator, deployer) | Key leak allows unauthorized bids or cap changes | Separate operator and owner roles. `.env` is gitignored (`chmod 600`), and the browser bundle only receives `NEXT_PUBLIC_*` public values |
| Callback gas balances (Unichain ETH & Lasna lREACT) | Empty contract halts Reactive delivery | `/api/v1/health` exposes live balances, and the owner can `withdraw()` unused funds |

## Smart Contract Security Controls

1. **Callback Authentication (`onlyCallback`)**: `ExposureGuard` requires both `msg.sender == callbackProxy` AND `rvmId == expectedRvmId` (verified in `test_callbackAuth`).
2. **Reactive Origin Filtering**: `ExposureReactive` validates `chain_id`, origin contract address, `topic_0`, and `trader` topic before emitting callbacks (`test_reactiveDropsStaleAndForeignEvents`), and only `SYSTEM_CONTRACT` can call `react()` (`test_reactOnlySystem`).
3. **Monotonic Nonce & Idempotency**: `onLimitSet` ignores `nonce <= book.limitNonce` (`test_staleLimitNonceIgnored`), and `onFill` ignores `filledTotal <= res.filledSeen` (`test_fillIsIdempotentAndOrderIndependent`).
4. **DoS-Resistant O(1) Enforcement**: Active orders are tracked in a per-market doubly-linked list (`_liveTail`, `_prevLive`, `_nextLive`) rather than scanning historical closed orders, preventing gas exhaustion even after hundreds of closed orders (`test_enforceReachesOldLiveOrdersPast60Closed`).
5. **Callback Gas Safety**: `_enforce` cancels at most 8 live bids per transaction (~370k gas vs 1,000,000 callback gas limit, verified by `test_gasWorstCaseEnforce`), and permissionless `enforce(market)` allows continuing cancellation if >8 bids remain excess.
6. **Reentrancy & Emergency Controls**: `ExposureGuard` uses a `nonReentrant` lock on state-mutating external calls, validates non-zero addresses in constructors, supports owner-only `pause()` / `unpause()` (blocking `placeBid` while keeping Reactive callbacks and cancels operational), and exposes owner-only `withdraw()`.

## Web & API Security

- Indexer REST API is strictly **read-only** with in-memory rate limiting (`600 req/min` per IP) and parameterized SQLite queries.
- Next.js sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, and HSTS headers in [`web/next.config.ts`](../web/next.config.ts).
- Private RPC API keys remain server-side only (`BASE_SEPOLIA_RPC`, `UNICHAIN_SEPOLIA_RPC`) and are never injected into the client bundle.
