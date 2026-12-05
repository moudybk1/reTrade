// Three strategies, one guard. Each strategy only knows submit() and cancel(); none of them
// tracks the shared limit:
//   market maker: keeps one resting bid near the live Hyperliquid mid, re-quoted as the price moves
//   TWAP:         works a total in slices, counting what the guard accepted, not what it asked
//   Agentic:      follows the web app's Nansen Smart Money signal (/api/nansen) + live mid
//
//   npm run runner
//
// Cost: placing a bid is a plain Unichain tx, but every venue cancel or fill also runs a paid Reactive
// loop (about 0.014 lREACT). For a long-running demo (deploy/systemd/retrade-runner.service) set
//   RUNNER_TICK_MS=60000        one tick a minute
//   MM_REQUOTE_BPS=50           re-quote only after the mid moves 0.5% (default 0: every tick)
//   MIN_REACTIVE_LREACT=0.15    below this Reactive balance the MM keeps its bid (default 0: off)
import { MARKET_SYMBOL, deployments, sleep } from '../shared/config.ts';
import { cancel, exposure, lasna, submit } from './guard.ts';

const TICK_MS = Number(process.env.RUNNER_TICK_MS ?? 5000);
const REQUOTE_BPS = Number(process.env.MM_REQUOTE_BPS ?? 0);
const MIN_REACTIVE = BigInt(Math.round(Number(process.env.MIN_REACTIVE_LREACT ?? 0) * 1e18));
const REACTIVE = deployments().contracts.reactive.address;
const BASE_COIN = MARKET_SYMBOL.split('-')[0]; // BTC
// The web route holds the Nansen key and its 15-min cache, so bot and UI share one client and one
// cache. Asked at most every NANSEN_SIGNAL_MIN minutes: the bot alone costs about 24 calls a day.
const SIGNAL_URL = process.env.NANSEN_SIGNAL_URL ?? 'http://localhost:3000/api/nansen';
const SIGNAL_MS = Number(process.env.NANSEN_SIGNAL_MIN ?? 60) * 60_000;

let mid = 60_000;

async function refreshLiveMid() {
  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'allMids' }),
    });
    if (!res.ok) return;
    const mids = (await res.json()) as Record<string, string>;
    const px = Number(mids[BASE_COIN]);
    if (Number.isFinite(px) && px > 0) mid = px;
  } catch {
    mid += (Math.random() - 0.5) * 40;
  }
}

type Bias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
let signal: { bias: Bias | null; at: number } = { bias: null, at: 0 };

async function readNansenBias(coin: string): Promise<Bias | null> {
  if (signal.at && Date.now() - signal.at < SIGNAL_MS) return signal.bias;
  try {
    const res = await fetch(`${SIGNAL_URL}?coin=${coin}`, { signal: AbortSignal.timeout(15_000) });
    const body = (await res.json()) as { summary?: { bias?: Bias } };
    signal = { bias: body.summary?.bias ?? null, at: Date.now() };
  } catch {
    signal = { bias: null, at: Date.now() }; // no web app or no key: Agentic trades without a bias
  }
  return signal.bias;
}

function report(name: string, r: Awaited<ReturnType<typeof submit>>) {
  const what = r.status === 'rejected' ? 'rejected' : `got ${r.accepted} (order #${r.orderId})`;
  console.log(`${name.padEnd(8)} asked ${r.requested}, ${what}  ${r.txHash}`);
}

let mmOrder: bigint | null = null;
let mmQuotedMid = 0;
async function marketMaker() {
  if (mmOrder !== null) {
    if ((Math.abs(mid - mmQuotedMid) / mmQuotedMid) * 10_000 < REQUOTE_BPS) return;
    if (MIN_REACTIVE > 0n && (await lasna.getBalance({ address: REACTIVE })) < MIN_REACTIVE) {
      console.log('MM       kept its bid: the Reactive balance is at the reserve and a re-quote costs a loop');
      return;
    }
    // A guard enforce or a fill may already have closed it; either way, quote fresh.
    await cancel(mmOrder).catch(() => {});
  }
  const r = await submit('mm', BigInt(Math.round(mid * 0.999)), 5n);
  mmOrder = r.orderId;
  mmQuotedMid = mid;
  report('MM', r);
}

let twapLeft = 60n;
async function twap() {
  if (twapLeft === 0n) return;
  const r = await submit('twap', BigInt(Math.round(mid)), twapLeft < 10n ? twapLeft : 10n);
  twapLeft -= r.accepted;
  report('TWAP', r);
}

async function agentic(tick: number) {
  if (tick % 4 !== 3) return;
  const bias = await readNansenBias(BASE_COIN);
  if (bias === 'BEARISH') {
    console.log(`Agentic  skipped bid: Nansen Smart Money bias on ${BASE_COIN} is BEARISH`);
    return;
  }
  const qty = bias === 'BULLISH' ? 20n : 15n;
  report(bias ? `Agentic[${bias}]` : 'Agentic', await submit('agentic', BigInt(Math.round(mid * 1.001)), qty));
}

for (let tick = 0; ; tick++) {
  // One failed RPC call or tx must not stop all three bots: log it and retry next tick.
  try {
    await refreshLiveMid();
    await marketMaker();
    await twap();
    await agentic(tick);
    const e = await exposure();
    console.log(`         mid $${Math.round(mid)}  limit ${e.limit}  filled ${e.filled}  open ${e.open}  remaining ${e.remaining}\n`);
  } catch (e) {
    console.error('tick failed, retrying:', e instanceof Error ? e.message.split('\n')[0] : e);
  }
  await sleep(TICK_MS);
}
