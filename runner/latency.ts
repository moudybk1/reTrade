// Runs N loops on one path and prints median and maximum latency for the README.
//
//   npm run latency -- --path limit --count 10
//   npm run latency -- --path fill --count 10
import { parseArgs } from 'node:util';
import { exposure, fill, median, setLimit, submit } from './guard.ts';
import type { Loop } from './guard.ts';

const { values } = parseArgs({ options: { path: { type: 'string', default: 'limit' }, count: { type: 'string', default: '10' } } });
const count = Number(values.count);
if (!['limit', 'fill'].includes(values.path) || !(count > 0)) throw new Error('Usage: --path limit|fill --count <n>');

const loops: Loop[] = [];
let { limit, filled, open } = await exposure();
// Only ever raise the limit here, so measuring never cancels anyone's bids.
if (limit < filled + open) limit = filled + open;

for (let i = 0; i < count; i++) {
  let loop = await setLimit(++limit);
  if (values.path === 'fill') {
    const bid = await submit('mm', 60_000n, 1n);
    if (!bid.orderId) throw new Error('Guard rejected the 1-contract probe bid');
    loop = await fill(bid.orderId, 1n);
  }
  loops.push(loop);
  console.log(`${i + 1}/${count}  about ${loop.latencySec} s on-chain, ${loop.wallMs} ms wall clock  ${loop.callbackTx}`);
}

const secs = loops.map((l) => l.latencySec);
const wall = loops.map((l) => l.wallMs / 1000);
console.log(
  `\n| ${values.path} | ${count} loops | median about ${median(secs)} s | max about ${Math.max(...secs)} s | ` +
    `wall clock median ${median(wall).toFixed(1)} s, max ${Math.max(...wall).toFixed(1)} s |`,
);
