// Three strategies, one guard. Each strategy only knows submit() and cancel(); none of them
// tracks the shared limit. Mini versions of Monday's strategies (docs/01, "Runner"):
//   market maker: keeps one resting bid, re-quoted every tick
//   TWAP:         works a total in slices, counting what the guard accepted, not what it asked
//   Agentic:      now and then one larger directional bid
//
//   npm run runner            (stop with Ctrl+C; the limit keeps holding without it)
import { sleep } from '../shared/config.ts';
import { cancel, exposure, submit } from './guard.ts';
import type { SubmitResult } from './guard.ts';

const TICK_MS = Number(process.env.RUNNER_TICK_MS ?? 5000);
let mid = 60_000;

function report(name: string, r: SubmitResult) {
  const what = r.status === 'rejected' ? 'rejected' : `got ${r.accepted} (order #${r.orderId})`;
  console.log(`${name.padEnd(8)} asked ${r.requested}, ${what}  ${r.txHash}`);
}

let mmOrder: bigint | null = null;
async function marketMaker() {
  if (mmOrder !== null) await cancel(mmOrder);
  const r = await submit('mm', BigInt(Math.round(mid * 0.999)), 5n);
  mmOrder = r.orderId;
  report('MM', r);
}

let twapLeft = 60n;
async function twap() {
  if (twapLeft === 0n) return;
  const r = await submit('twap', BigInt(Math.round(mid)), twapLeft < 10n ? twapLeft : 10n);
  twapLeft -= r.accepted; // a trimmed or rejected slice stays in the target for the next tick
  report('TWAP', r);
}

async function agentic(tick: number) {
  if (tick % 4 !== 3) return;
  report('Agentic', await submit('agentic', BigInt(Math.round(mid * 1.001)), 15n));
}

for (let tick = 0; ; tick++) {
  mid += (Math.random() - 0.5) * 40;
  // One operator key, so strategies take turns; on-chain they still compete for the same room.
  await marketMaker();
  await twap();
  await agentic(tick);
  const e = await exposure();
  console.log(`         limit ${e.limit}  filled ${e.filled}  open ${e.open}  remaining ${e.remaining}\n`);
  await sleep(TICK_MS);
}
