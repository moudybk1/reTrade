// Runs N end-to-end Reactive loops on one path and prints p50 / p95 / max latency
// (both on-chain timestamp delta and millisecond wall-clock) plus the Every Second Counts
// risk-window comparison against polling keepers and traditional cross-chain bridges.
//
//   npm run latency -- --path limit --count 10
//   npm run latency -- --path fill --count 10
//   npm run latency -- --path cancel --count 10
import { parseArgs } from 'node:util';
import { exposure, fill, median, setLimit, submit, venueCancel } from './guard.ts';
import type { Loop } from './guard.ts';

function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1);
  return s[Math.max(0, idx)];
}

const { values } = parseArgs({
  options: {
    path: { type: 'string', default: 'limit' },
    count: { type: 'string', default: '10' },
  },
});
const count = Number(values.count);
if (!['limit', 'fill', 'cancel'].includes(values.path) || !(count > 0)) {
  throw new Error('Usage: --path limit|fill|cancel --count <n>');
}

const loops: Loop[] = [];
let { limit, filled, open } = await exposure();
// Only ever raise the limit here, so measuring never cancels anyone's bids.
if (limit < filled + open) limit = filled + open;

for (let i = 0; i < count; i++) {
  let loop: Loop;
  if (values.path === 'limit') {
    loop = await setLimit(++limit);
  } else {
    if (limit <= filled + open) {
      await setLimit(++limit);
    }
    const bid = await submit('mm', 60_000n, 1n);
    if (!bid.orderId) throw new Error('Guard rejected the 1-contract probe bid');
    loop = values.path === 'fill' ? await fill(bid.orderId, 1n) : await venueCancel(bid.orderId);
    if (values.path === 'fill') filled += 1n;
  }
  loops.push(loop);
  console.log(
    `${String(i + 1).padStart(2)}/${count}  on-chain ~${loop.latencySec} s | wall ${loop.wallMs} ms  ` +
      `origin=${loop.originTx.slice(0, 10)}… reactive=${loop.reactiveTx.slice(0, 10)}… cb=${loop.callbackTx.slice(0, 10)}…`,
  );
}

const secs = loops.map((l) => l.latencySec);
const wallMs = loops.map((l) => l.wallMs);
const medSec = median(secs);
const p95Sec = percentile(secs, 95);
const maxSec = Math.max(...secs);
const medWall = median(wallMs);
const p95Wall = percentile(wallMs, 95);
const maxWall = Math.max(...wallMs);

console.log('\n=== Every Second Counts · Latency Summary ===');
console.log(
  `| ${values.path} | ${count} loops | on-chain p50 ~${medSec}s / p95 ~${p95Sec}s / max ~${maxSec}s | ` +
    `wall p50 ${(medWall / 1000).toFixed(2)}s (${Math.round(medWall)}ms) / p95 ${(p95Wall / 1000).toFixed(2)}s / max ${(maxWall / 1000).toFixed(2)}s |`,
);

// Risk-window comparison (at 5 contracts/s bot order velocity)
const vel = 5;
const reactiveSec = Math.max(1, medWall / 1000);
console.log('\n=== Risk Window Leakage Comparison (5 contracts/s bot flow) ===');
console.log(`- Reactive Omni (~${reactiveSec.toFixed(1)} s wall): ~${(reactiveSec * vel).toFixed(0)} contracts exposure window (1.0x baseline)`);
console.log(`- Polling Keeper (30.0 s interval): ~${(30 * vel).toFixed(0)} contracts window (${(30 / reactiveSec).toFixed(1)}x slower)`);
console.log(`- Cross-Chain Bridge (300.0 s relay): ~${(300 * vel).toFixed(0)} contracts window (${(300 / reactiveSec).toFixed(0)}x slower)`);
