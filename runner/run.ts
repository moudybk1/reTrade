// Three strategies, one guard. Each strategy only knows submit() and cancel(); none of them
// tracks the shared limit:
//   market maker: keeps one resting bid near the live Hyperliquid mid, re-quoted as the price moves
//   TWAP:         works a total in slices, counting what the guard accepted, not what it asked. A slice the
//                 price has fallen through is taken back and worked again at the live price. After a
//                 rejection it waits 15 ticks before asking again.
//   Agentic:      follows the web app's Nansen Smart Money signal (/api/nansen) + live mid
//
//   npm run runner
//
// Bids still resting from an earlier run are picked up from the guard on start, so a restart neither
// leaks the old market maker bid nor works the TWAP total twice.
//
// Cost: placing a bid is a plain Unichain tx, but every venue cancel or fill also runs a paid Reactive
// loop (about 0.014 lREACT). For a long-running demo (deploy/systemd/retrade-runner.service) set
//   RUNNER_TICK_MS=60000        one tick a minute
//   MM_REQUOTE_BPS=50           re-quote the MM and re-price TWAP slices only after a 0.5% move (default 0: every tick)
//   MIN_REACTIVE_LREACT=0.15    below this Reactive balance no bot cancels anything (default 0: off)
import { guardAbi, venueAbi } from '../shared/abi.ts';
import { MARKET_ID, MARKET_SYMBOL, STRATEGY_NAME, deployments, sleep } from '../shared/config.ts';
import type { Strategy } from '../shared/config.ts';
import { cancel, exposure, lasna, submit, uni } from './guard.ts';

const TICK_MS = Number(process.env.RUNNER_TICK_MS ?? 5000);
const REQUOTE_BPS = Number(process.env.MM_REQUOTE_BPS ?? 0);
const MIN_REACTIVE = BigInt(Math.round(Number(process.env.MIN_REACTIVE_LREACT ?? 0) * 1e18));
const { reactive, guard, venue } = deployments().contracts;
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

// ---------------------------------------------------------------- the bots' resting bids

/** Each bot quotes at its own offset from the mid, so a bid's price gives back the mid it was quoted at. */
const OFFSET: Record<Strategy, number> = { mm: 0.999, twap: 1, agentic: 1.001 };
type Bid = { id: bigint; strategy: Strategy; price: number };
let bids: Bid[] = [];

/** How far the mid has moved since this bid was quoted, in bps. */
const moved = (b: Bid) => (Math.abs(mid - b.price / OFFSET[b.strategy]) / mid) * 10_000;

const reservation = (id: bigint) =>
  uni.readContract({ address: guard.address, abi: guardAbi, functionName: 'reservations', args: [id] });

/** On start: the bids still live from an earlier run. Returns the TWAP size already resting. */
async function loadBids(): Promise<bigint> {
  let twapOpen = 0n;
  const count = await uni.readContract({
    address: guard.address,
    abi: guardAbi,
    functionName: 'orderCount',
    args: [MARKET_ID],
  });
  for (let i = 0n; i < count; i++) {
    const id = await uni.readContract({
      address: guard.address,
      abi: guardAbi,
      functionName: 'orderIdAt',
      args: [MARKET_ID, i],
    });
    const [, strategyId, reserved, filledSeen, live] = await reservation(id);
    if (!live) continue;
    const [, , price] = await uni.readContract({ address: venue.address, abi: venueAbi, functionName: 'orders', args: [id] });
    const strategy = STRATEGY_NAME[strategyId];
    bids.push({ id, strategy, price: Number(price) });
    if (strategy === 'twap') twapOpen += reserved - filledSeen;
  }
  const list = bids.map((b) => `#${b.id} ${b.strategy} @ ${b.price}`).join(', ');
  console.log(`Picked up ${bids.length} resting bids${list ? `: ${list}` : ''}`);
  return twapOpen;
}

/** Forgets bids the taker filled, the venue cancelled or a lower cap released since the last tick. */
async function pruneBids() {
  const live = await Promise.all(bids.map((b) => reservation(b.id).then((r) => r[4])));
  bids = bids.filter((_, i) => live[i]);
}

/** Every cancel runs a paid Reactive loop: at the reserve, bids stay where they are. */
async function canCancel() {
  return MIN_REACTIVE === 0n || (await lasna.getBalance({ address: reactive.address })) >= MIN_REACTIVE;
}

/** Cancels one bid and returns the size released. A fill or a lower cap may have closed it already. */
async function drop(b: Bid): Promise<bigint> {
  bids = bids.filter((x) => x !== b);
  return (await cancel(b.id).catch(() => ({ released: 0n }))).released;
}

async function place(strategy: Strategy, qty: bigint, label: string) {
  const price = Math.round(mid * OFFSET[strategy]);
  const r = await submit(strategy, BigInt(price), qty);
  if (r.orderId !== null) bids.push({ id: r.orderId, strategy, price });
  const what = r.status === 'rejected' ? 'rejected' : `got ${r.accepted} (order #${r.orderId})`;
  console.log(`${label.padEnd(8)} asked ${r.requested}, ${what}  ${r.txHash}`);
  return r;
}

// ---------------------------------------------------------------- strategies

async function marketMaker() {
  const mine = bids.filter((b) => b.strategy === 'mm');
  if (mine.length && mine.every((b) => moved(b) < REQUOTE_BPS)) return;
  if (mine.length && !(await canCancel())) {
    console.log('MM       kept its bid: the Reactive balance is at the reserve and a re-quote costs a loop');
    return;
  }
  for (const b of mine) await drop(b);
  await place('mm', 5n, 'MM');
}

let twapLeft = 60n;
let twapWaitUntil = 0;
async function twap(tick: number) {
  // A bid above the market would have filled on a real venue. The demo venue has no matching engine,
  // so TWAP takes back the slices the price has fallen through and works them again at the live price.
  for (const b of bids.filter((b) => b.strategy === 'twap' && b.price > mid && moved(b) >= REQUOTE_BPS)) {
    if (!(await canCancel())) {
      console.log('TWAP     kept its slices: the Reactive balance is at the reserve and a cancel costs a loop');
      break;
    }
    twapLeft += await drop(b);
  }
  if (twapLeft === 0n || tick < twapWaitUntil) return;
  const r = await place('twap', twapLeft < 10n ? twapLeft : 10n, 'TWAP');
  twapLeft -= r.accepted;
  // TWAP never learns the cap, only that the guard said no, so it backs off instead of asking every tick.
  if (r.status === 'rejected') twapWaitUntil = tick + 15;
}

async function agentic(tick: number) {
  if (tick % 4 !== 3) return;
  const bias = await readNansenBias(BASE_COIN);
  if (bias === 'BEARISH') {
    console.log(`Agentic  skipped bid: Nansen Smart Money bias on ${BASE_COIN} is BEARISH`);
    return;
  }
  await place('agentic', bias === 'BULLISH' ? 20n : 15n, bias ? `Agentic[${bias}]` : 'Agentic');
}

await refreshLiveMid();
twapLeft -= await loadBids();
if (twapLeft < 0n) twapLeft = 0n;

for (let tick = 0; ; tick++) {
  // One failed RPC call or tx must not stop all three bots: log it and retry next tick.
  try {
    await refreshLiveMid();
    await pruneBids();
    await marketMaker();
    await twap(tick);
    await agentic(tick);
    const e = await exposure();
    console.log(`         mid $${Math.round(mid)}  limit ${e.limit}  filled ${e.filled}  open ${e.open}  remaining ${e.remaining}\n`);
  } catch (e) {
    console.error('tick failed, retrying:', e instanceof Error ? e.message.split('\n')[0] : e);
  }
  await sleep(TICK_MS);
}
