// The MVP acceptance scenario from docs/04-mvp.md, steps 0 to 8, with no manual steps.
// Checks the guard state after every step and writes LOOP.md with every tx hash.
//
//   npm run demo            (testnets, needs .env and deployments.json)
//   LOCAL=1 npm run demo    (against `npm run local`)
import { writeFileSync } from 'node:fs';
import { parseEventLogs } from 'viem';
import { guardAbi } from '../shared/abi.ts';
import { CHAINS, LOCAL, LOOP_PATH, deployments, txUrl } from '../shared/config.ts';
import type { ChainKey } from '../shared/config.ts';
import { exposure, fill, setLimit, submit, uni, venueCancel } from './guard.ts';
import type { Loop } from './guard.ts';

const PRICE = 60_000n;
const link = (chain: ChainKey, hash: string) => (LOCAL ? `\`${hash}\`` : `[\`${hash.slice(0, 10)}…\`](${txUrl(chain, hash)})`);

const steps: string[] = [];
const loops: string[] = [];

async function step(n: number, action: string, expect: [number, number, number, number], txs: string[] = []) {
  const e = await exposure();
  const got = [e.limit, e.filled, e.open, e.remaining].map(Number);
  console.log(`step ${n}: ${action}\n        limit ${got[0]}  filled ${got[1]}  open ${got[2]}  remaining ${got[3]}`);
  if (got.join() !== expect.join()) {
    throw new Error(`Step ${n} expected limit/filled/open/remaining ${expect.join('/')}, guard shows ${got.join('/')}`);
  }
  steps.push(`| ${n} | ${action} | ${got.join(' | ')} | ${txs.join(' ')} |`);
}

function record(n: number, loop: Loop) {
  const origin = loop.kind === 'limit' ? 'base' : 'unichain';
  console.log(`        ${loop.kind} loop: about ${loop.latencySec} s on-chain, ${loop.wallMs} ms wall clock`);
  loops.push(
    `| ${n} | ${loop.kind} | ${link(origin, loop.originTx)} | ${link('lasna', loop.reactiveTx)} | ` +
      `${link('unichain', loop.callbackTx)} | about ${loop.latencySec} s | ${(loop.wallMs / 1000).toFixed(1)} s |`,
  );
}

const start = await exposure();
if (start.limitNonce !== 0n || start.filled !== 0n || start.open !== 0n) {
  throw new Error('The demo scenario starts from a fresh deploy (no limit, no orders). Redeploy, then run it again.');
}

await step(0, 'Deployed, no limit yet', [0, 0, 0, 0]);

const rejected = await submit('agentic', PRICE, 10n);
if (rejected.status !== 'rejected') throw new Error('Expected Rejected before any limit is set');
await step(1, 'Agentic asks 10 before a limit exists: `Rejected`', [0, 0, 0, 0], [link('unichain', rejected.txHash)]);

let loop = await setLimit(100n);
record(2, loop);
await step(2, '`setLimit(100)`, wait for `LimitApplied`', [100, 0, 0, 100]);

const agentic = await submit('agentic', PRICE, 70n);
loop = await fill(agentic.orderId!, 70n);
record(3, loop);
await step(3, 'Agentic places 70, taker fills 70', [100, 70, 0, 30], [link('unichain', agentic.txHash)]);

const mm = await submit('mm', PRICE, 20n);
await step(4, 'Market maker places 20', [100, 70, 20, 10], [link('unichain', mm.txHash)]);

const twap = await submit('twap', PRICE, 25n);
if (twap.requested !== 25n || twap.accepted !== 10n) throw new Error('Expected Reserved(requested=25, accepted=10)');
await step(5, 'TWAP asks 25, gets 10: `Reserved(requested=25, accepted=10)`', [100, 70, 30, 0], [
  link('unichain', twap.txHash),
]);

loop = await fill(mm.orderId!, 20n);
record(6, loop);
await step(6, 'Taker fills the market maker bid 20', [100, 90, 10, 0]);

// From here on the operator sends nothing: the limit callback itself cancels the TWAP bid.
loop = await setLimit(80n);
record(7, loop);
const released = parseEventLogs({
  abi: guardAbi,
  logs: (await uni.getTransactionReceipt({ hash: loop.callbackTx })).logs,
  eventName: 'Released',
});
if (released.length !== 1 || released[0].args.orderId !== twap.orderId || released[0].args.reason !== 2) {
  throw new Error('Expected Released(reason=2) for the TWAP bid inside the limit callback');
}
await step(7, 'Runner off, `setLimit(80)`: the callback cancels the TWAP bid, `Released(reason=2)`', [80, 90, 0, 0]);

loop = await setLimit(120n);
record(8, loop);
const mm2 = await submit('mm', PRICE, 20n);
loop = await venueCancel(mm2.orderId!);
record(8, loop);
await step(8, '`setLimit(120)`, market maker places 20, venue admin `venueCancel`: `Released(reason=3)`', [120, 90, 0, 30], [
  link('unichain', mm2.txHash),
]);

const d = deployments();
const contracts = (Object.keys(d.contracts) as (keyof typeof d.contracts)[]).map((name) => {
  const c = d.contracts[name];
  return `| ${name} | ${CHAINS[c.chain].name} | \`${c.address}\` |`;
});

writeFileSync(
  LOOP_PATH,
  `# LOOP

One full run of \`runner/demo.ts\`${LOCAL ? ' on local anvil (not a submission artifact)' : ''}, ${new Date().toISOString()}.

## Contracts

| Contract | Chain | Address |
| --- | --- | --- |
${contracts.join('\n')}

## Scenario

Guard state read from \`books(market)\` after each step.

| Step | Action | Limit | Filled | Open | Remaining | Order tx |
| --- | --- | --- | --- | --- | --- | --- |
${steps.join('\n')}

Step 7 ends with filled above the limit on purpose: Guard never sells filled size, it only rejects new orders.

## Loops

Origin event, reactive transaction, callback. Latency is the guard event timestamp minus the origin
event timestamp, both on-chain, at one second resolution.

| Step | Path | Origin tx | Reactive tx (Lasna) | Callback tx (Unichain Sepolia) | Latency | Wall clock |
| --- | --- | --- | --- | --- | --- | --- |
${loops.join('\n')}
`,
);
console.log(`\nAll 9 steps match docs/04-mvp.md. Wrote ${LOOP_PATH}`);
