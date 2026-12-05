// Read-only REST API, docs/08-api.md section 8.2. Every state change is an on-chain
// transaction; nothing here writes.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { CHAINS, MARKETS, STRATEGY, STRATEGY_NAME } from '../shared/config.ts';
import type { ChainKey, Strategy } from '../shared/config.ts';
import { d, db, now } from './db.ts';
import { balances } from './sync.ts';

const ACTIVE_MARKET_IDS = new Set<string>(MARKETS.map((m) => m.id));

type Row = Record<string, string | number | null>;
const all = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).all(...p) as Row[];
const get = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).get(...p) as Row | undefined;

class ApiError extends Error {
  status: 400 | 404;
  code: string;
  constructor(status: 400 | 404, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (message: string) => new ApiError(400, 'invalid_parameter', message);

// ---------------------------------------------------------------- params

function oneOf<T extends string>(c: Context, name: string, allowed: readonly T[]): T | null {
  const v = c.req.query(name);
  if (v === undefined) return null;
  if (!allowed.includes(v as T)) throw bad(`${name} must be one of: ${allowed.join(', ')}`);
  return v as T;
}

/** ?limit= (default 50, max 200) and ?cursor= (opaque; here the row offset). */
function page(c: Context) {
  const limit = Number(c.req.query('limit') ?? 50);
  const offset = Number(c.req.query('cursor') ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw bad('limit must be a whole number from 1 to 200');
  if (!Number.isInteger(offset) || offset < 0) throw bad('cursor is not valid');
  return { limit, offset };
}
// ponytail: offset cursor, fine for thousands of rows; switch to a (ts, id) keyset cursor if tables grow
const paged = (rows: Row[], limit: number, offset: number, map: (r: Row) => unknown) => ({
  items: rows.slice(0, limit).map(map),
  nextCursor: rows.length > limit ? String(offset + limit) : null,
});

function market(c: Context): { id: string; symbol: string } {
  const key = c.req.param('market') ?? '';
  const m = get('SELECT market_id AS id, symbol FROM markets WHERE symbol = ? OR market_id = ?', key, key.toLowerCase());
  if (!m || !ACTIVE_MARKET_IDS.has(String(m.id))) throw new ApiError(404, 'market_not_found', `Unknown market: ${key}`);
  return m as { id: string; symbol: string };
}

const STRATEGIES = Object.keys(STRATEGY) as Strategy[];
const LABEL: Record<number, string> = { 1: 'Market maker', 2: 'TWAP', 3: 'Agentic' };
const REASON = ['', 'operator', 'limit_lowered', 'venue'];
const chainId = (key: ChainKey) => CHAINS[key].id;

// ---------------------------------------------------------------- shapes

function sentence(r: Row): string {
  const who = LABEL[Number(r.strategy)];
  switch (r.type) {
    case 'reserved':
      return `${who} asked for ${r.requested}. Guard accepted all of it.`;
    case 'trimmed':
      return `${who} asked for ${r.requested}. Guard accepted ${r.accepted}.`;
    case 'rejected':
      return `${who} asked for ${r.requested}. Guard rejected it: ${r.limit_at === '0' ? 'no limit set yet' : r.remaining_before !== null && r.remaining_before !== '0' ? 'the guard is paused' : 'no room left'}.`;
    case 'released':
      if (r.release_reason === 1) return `${who} cancelled order #${r.order_id}. ${r.accepted} contracts freed.`;
      if (r.release_reason === 2) return `Limit dropped to ${r.limit_at}. Guard cancelled order #${r.order_id}. ${r.accepted} contracts freed.`;
      return `The venue cancelled order #${r.order_id}. ${r.accepted} contracts freed.`;
    case 'fill':
      return `Order #${r.order_id}: ${r.accepted} of ${r.requested} filled.`;
    default: {
      const l = get('SELECT applied_ts - origin_ts AS t FROM limits WHERE market_id = ? AND applied_tx = ?', r.market_id, r.tx_hash);
      return `Limit set to ${r.limit_at}${l ? ` in ${l.t} s` : ''}.`;
    }
  }
}

const decision = (r: Row) => ({
  id: r.id,
  type: r.type,
  strategy: r.strategy ? STRATEGY_NAME[Number(r.strategy)] : null,
  orderId: r.order_id === null ? null : String(r.order_id),
  requested: r.requested,
  accepted: r.accepted,
  reason: r.release_reason ? REASON[Number(r.release_reason)] : null,
  snapshot: { limit: r.limit_at, filled: r.filled_at, open: r.open_at, remainingBefore: r.remaining_before },
  sentence: sentence(r),
  txHash: r.tx_hash,
  timestamp: r.ts,
});

const order = (r: Row) => ({
  orderId: String(r.order_id),
  strategy: STRATEGY_NAME[Number(r.strategy)],
  price: r.price,
  requested: r.requested,
  accepted: r.accepted,
  filled: r.filled,
  status: r.status,
  releaseReason: r.release_reason ? REASON[Number(r.release_reason)] : null,
  placedTx: r.placed_tx,
  placedTs: r.placed_ts,
  closedTs: r.closed_ts,
});

const leg = (chain: number, tx: string | number | null, ts: string | number | null) =>
  tx ? { chainId: chain, txHash: tx, timestamp: ts } : null;
const loop = (r: Row) => ({
  id: r.id,
  kind: r.kind,
  market: r.market_symbol ?? null,
  status: r.status,
  origin: leg(Number(r.origin_chain), r.origin_tx, r.origin_ts),
  reactive: leg(chainId('lasna'), r.reactive_tx, r.reactive_ts),
  callback: leg(chainId('unichain'), r.callback_tx, r.callback_ts),
  latencySec: r.latency_sec,
});

// ---------------------------------------------------------------- app

/** Seconds since the slowest chain was last read successfully. */
function lagSec(): number {
  const r = get('SELECT MIN(updated_at) AS t FROM sync_cursors')!;
  return now() - Number(r.t);
}

/** 60 s behind or more: still send the data, but as 503 under `stale` (docs/08-api.md). */
function send(c: Context, data: unknown) {
  c.header('Cache-Control', 'no-store');
  if (lagSec() > 60) {
    return c.json({ error: { code: 'indexer_behind', message: 'The indexer is more than 60 s behind.' }, stale: data }, 503);
  }
  return c.json(data);
}

export const app = new Hono().basePath('/api/v1');

app.use(cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', allowMethods: ['GET'] }));

// 600 requests per minute per IP. One open app tab polls about 30 times a minute, and visitors on a shared
// network (one office or venue Wi-Fi) arrive from a single IP, so 180 ran out at about six tabs.
const hits = new Map<string, { n: number; reset: number }>();
const RATE = Number(process.env.RATE_LIMIT_PER_MIN ?? 600);
app.use(async (c, next) => {
  const ip = c.req.header('x-forwarded-for')?.split(',')[0].trim() || (c.env as { incoming?: { socket?: { remoteAddress?: string } } }).incoming?.socket?.remoteAddress || 'local';
  const t = Date.now();
  let h = hits.get(ip);
  if (!h || h.reset < t) hits.set(ip, (h = { n: 0, reset: t + 60_000 }));
  if (++h.n > RATE) return c.json({ error: { code: 'rate_limited', message: 'Too many requests. Try again in a minute.' } }, 429);
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  await next();
});

app.onError((e, c) => {
  if (e instanceof ApiError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
  console.error(e);
  return c.json({ error: { code: 'internal_error', message: 'Something went wrong.' } }, 500);
});
app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such endpoint.' } }, 404));

app.get('/health', (c) => {
  const cursors = all('SELECT c.name, c.chain_id, s.last_block, s.updated_at FROM sync_cursors s JOIN contracts c ON c.name = s.contract');
  const lag = lagSec();
  c.header('Cache-Control', 'no-store');
  return c.json({
    status: lag > 60 ? 'behind' : 'ok',
    lagSec: lag,
    lastBlock: Object.fromEntries(cursors.map((r) => [r.chain_id, r.last_block])),
    pendingLoops: get("SELECT COUNT(*) AS n FROM loops WHERE status = 'pending'")!.n,
    balances, // wei; the loop stops when the guard or the reactive contract runs dry
  });
});

app.get('/config', (c) => {
  c.header('Cache-Control', 'max-age=60');
  return c.json({
    chains: all('SELECT chain_id AS chainId, name, explorer_url AS explorerUrl FROM chains'),
    contracts: all('SELECT name, chain_id AS chainId, address, deploy_block AS deployBlock, deploy_tx AS deployTx FROM contracts'),
    markets: all('SELECT market_id AS id, symbol FROM markets').filter((r) => ACTIVE_MARKET_IDS.has(String(r.id))),
    trader: d.trader,
  });
});

app.get('/markets', (c) => {
  const rows = all(
    `SELECT m.market_id AS id, m.symbol, e.limit_value, e.limit_nonce, e.filled, e.open,
            (SELECT MAX(nonce) FROM limits l WHERE l.market_id = m.market_id) AS reg_nonce,
            (SELECT COUNT(*) FROM orders o WHERE o.market_id = m.market_id AND o.status = 'live') AS live_orders
     FROM markets m
     JOIN exposure e ON e.market_id = m.market_id
     ORDER BY m.rowid`,
  ).filter((r) => ACTIVE_MARKET_IDS.has(String(r.id)));
  return send(c, {
    items: rows.map((r) => {
      const limit = BigInt(r.limit_value!);
      const used = BigInt(r.filled!) + BigInt(r.open!);
      const regNonce = r.reg_nonce === null ? 0 : Number(r.reg_nonce);
      const guardNonce = Number(r.limit_nonce ?? 0);
      return {
        id: r.id,
        symbol: r.symbol,
        limit: r.limit_value,
        filled: r.filled,
        open: r.open,
        remaining: (limit > used ? limit - used : 0n).toString(),
        limitStatus: regNonce === 0 ? 'unset' : regNonce > guardNonce ? 'pending' : 'applied',
        liveOrders: Number(r.live_orders ?? 0),
      };
    }),
  });
});

app.get('/markets/:market/exposure', (c) => {
  const m = market(c);
  const e = get('SELECT * FROM exposure WHERE market_id = ?', m.id)!;
  const registry = get('SELECT max_long, nonce, origin_ts FROM limits WHERE market_id = ? ORDER BY nonce DESC LIMIT 1', m.id);
  const applied = get('SELECT applied_ts, applied_ts - origin_ts AS latency FROM limits WHERE market_id = ? AND nonce = ?', m.id, e.limit_nonce);
  const used = BigInt(e.filled!) + BigInt(e.open!);
  const limit = BigInt(e.limit_value!);
  const orderRows = all('SELECT strategy, accepted, filled, status FROM orders WHERE market_id = ?', m.id);
  const totals = new Map<number, { open: bigint; filled: bigint }>();
  for (const o of orderRows) {
    const strat = Number(o.strategy);
    const cur = totals.get(strat) ?? { open: 0n, filled: 0n };
    const filled = BigInt(o.filled!);
    cur.filled += filled;
    if (o.status === 'live') cur.open += BigInt(o.accepted!) - filled;
    totals.set(strat, cur);
  }
  const baseBlock = get("SELECT last_block FROM sync_cursors WHERE contract = 'registry'")!.last_block;
  return send(c, {
    market: m,
    limit: e.limit_value,
    filled: e.filled,
    open: e.open,
    remaining: (limit > used ? limit - used : 0n).toString(),
    limitStatus: !registry ? 'unset' : Number(registry.nonce) > Number(e.limit_nonce) ? 'pending' : 'applied',
    registry: registry ? { maxLong: registry.max_long, nonce: String(registry.nonce), setAt: registry.origin_ts } : null,
    guard: { limit: e.limit_value, nonce: String(e.limit_nonce), appliedAt: applied?.applied_ts ?? null, latencySec: applied?.latency ?? null },
    byStrategy: STRATEGIES.map((s) => {
      const t = totals.get(STRATEGY[s]);
      return { strategy: s, open: (t?.open ?? 0n).toString(), filled: (t?.filled ?? 0n).toString() };
    }),
    asOfBlock: { unichainSepolia: e.as_of_block, baseSepolia: baseBlock },
  });
});

app.get('/markets/:market/limits', (c) => {
  const m = market(c);
  const { limit, offset } = page(c);
  const exp = get('SELECT limit_nonce AS n FROM exposure WHERE market_id = ?', m.id);
  const guardNonce = Number(exp?.n ?? 0);
  const rows = all('SELECT * FROM limits WHERE market_id = ? ORDER BY nonce DESC LIMIT ? OFFSET ?', m.id, limit + 1, offset);
  return send(
    c,
    paged(rows, limit, offset, (r) => ({
      nonce: String(r.nonce),
      maxLong: r.max_long,
      status: r.applied_tx ? 'applied' : Number(r.nonce) <= guardNonce ? 'superseded' : 'pending',
      originTx: r.origin_tx,
      originTs: r.origin_ts,
      appliedTx: r.applied_tx,
      appliedTs: r.applied_ts,
      latencySec: r.applied_ts === null ? null : Number(r.applied_ts) - Number(r.origin_ts),
    })),
  );
});

app.get('/markets/:market/orders', (c) => {
  const m = market(c);
  const { limit, offset } = page(c);
  const status = oneOf(c, 'status', ['live', 'filled', 'released']);
  const strategy = oneOf(c, 'strategy', STRATEGIES);
  const rows = all(
    'SELECT * FROM orders WHERE market_id = ? AND (? IS NULL OR status = ?) AND (? IS NULL OR strategy = ?) ORDER BY order_id DESC LIMIT ? OFFSET ?',
    m.id, status, status, strategy && STRATEGY[strategy], strategy && STRATEGY[strategy], limit + 1, offset,
  );
  return send(c, paged(rows, limit, offset, order));
});

app.get('/orders/:orderId', (c) => {
  const id = Number(c.req.param('orderId'));
  if (!Number.isInteger(id) || id < 1) throw bad('orderId must be a positive whole number');
  const r = get('SELECT * FROM orders WHERE order_id = ?', id);
  if (!r) throw new ApiError(404, 'order_not_found', `Unknown order: ${id}`);
  const decisions = all('SELECT * FROM decisions WHERE order_id = ? ORDER BY ts, id', id);
  return send(c, { ...order(r), decisions: decisions.map(decision) });
});

app.get('/markets/:market/events', (c) => {
  const m = market(c);
  const { limit, offset } = page(c);
  const type = oneOf(c, 'type', ['reserved', 'trimmed', 'rejected', 'released', 'fill', 'limit']);
  const strategy = oneOf(c, 'strategy', STRATEGIES);
  const rows = all(
    'SELECT * FROM decisions WHERE market_id = ? AND (? IS NULL OR type = ?) AND (? IS NULL OR strategy = ?) ORDER BY ts DESC, rowid DESC LIMIT ? OFFSET ?',
    m.id, type, type, strategy && STRATEGY[strategy], strategy && STRATEGY[strategy], limit + 1, offset,
  );
  return send(c, paged(rows, limit, offset, decision));
});

app.get('/loops', (c) => {
  const { limit, offset } = page(c);
  const kind = oneOf(c, 'kind', ['limit', 'fill', 'cancel']);
  const status = oneOf(c, 'status', ['pending', 'complete', 'stale']);
  const marketKey = c.req.query('market');
  let marketId: string | null = null;
  if (marketKey) {
    const m = get('SELECT market_id AS id FROM markets WHERE symbol = ? OR market_id = ?', marketKey, marketKey.toLowerCase());
    if (!m || !ACTIVE_MARKET_IDS.has(String(m.id))) throw new ApiError(404, 'market_not_found', `Unknown market: ${marketKey}`);
    marketId = String(m.id);
  }
  // Loops the guard settled itself (no callback tx) are bookkeeping, not evidence: left out unless asked for by id.
  const rows = all(
    `SELECT l.*,
            COALESCE(
              CASE WHEN l.kind = 'limit' THEN m1.symbol END,
              m2.symbol
            ) AS market_symbol
     FROM loops l
     LEFT JOIN markets m1 ON l.kind = 'limit' AND m1.market_id = l.ref
     LEFT JOIN orders o ON l.kind IN ('fill', 'cancel') AND o.order_id = CAST(l.ref AS INTEGER)
     LEFT JOIN markets m2 ON m2.market_id = o.market_id
     WHERE (? IS NULL OR l.kind = ?)
       AND (? IS NULL OR l.status = ?)
       AND (? IS NULL OR (l.kind = 'limit' AND l.ref = ?) OR (l.kind IN ('fill', 'cancel') AND o.market_id = ?))
       AND NOT (l.status = 'complete' AND l.callback_tx IS NULL)
     ORDER BY l.origin_ts DESC, l.rowid DESC LIMIT ? OFFSET ?`,
    kind, kind, status, status, marketId, marketId, marketId, limit + 1, offset,
  );
  return send(c, paged(rows, limit, offset, loop));
});

app.get('/loops/:id', (c) => {
  const r = get(
    `SELECT l.*,
            COALESCE(
              CASE WHEN l.kind = 'limit' THEN m1.symbol END,
              m2.symbol
            ) AS market_symbol
     FROM loops l
     LEFT JOIN markets m1 ON l.kind = 'limit' AND m1.market_id = l.ref
     LEFT JOIN orders o ON l.kind IN ('fill', 'cancel') AND o.order_id = CAST(l.ref AS INTEGER)
     LEFT JOIN markets m2 ON m2.market_id = o.market_id
     WHERE l.id = ?`,
    c.req.param('id'),
  );
  if (!r) throw new ApiError(404, 'loop_not_found', `Unknown loop: ${c.req.param('id')}`);
  return send(c, loop(r));
});

app.get('/stats/latency', (c) => {
  const out = (['limit', 'fill', 'cancel'] as const).map((kind) => {
    // Median and p95 are computed here from the sorted latencies, as the doc says.
    const xs = all("SELECT latency_sec AS s FROM loops WHERE kind = ? AND status = 'complete' AND callback_tx IS NOT NULL ORDER BY latency_sec", kind).map((r) => Number(r.s));
    const n = xs.length;
    const median = n === 0 ? null : n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
    return { kind, count: n, medianSec: median, p95Sec: n ? xs[Math.min(n - 1, Math.ceil(n * 0.95) - 1)] : null, maxSec: n ? xs[n - 1] : null };
  });
  return send(c, { paths: out });
});

app.get('/delta/rebalances', (c) => {
  const { limit, offset } = page(c);
  const marketKey = c.req.query('market');
  let marketId: string | null = null;
  if (marketKey) {
    const m = get('SELECT market_id AS id FROM markets WHERE symbol = ? OR market_id = ?', marketKey, marketKey.toLowerCase());
    if (!m || !ACTIVE_MARKET_IDS.has(String(m.id))) throw new ApiError(404, 'market_not_found', `Unknown market: ${marketKey}`);
    marketId = String(m.id);
  }
  const rows = all(
    `SELECT d.*, m.symbol AS market_symbol
     FROM delta_rebalances d
     JOIN markets m ON m.market_id = d.market_id
     WHERE (? IS NULL OR d.market_id = ?)
     ORDER BY d.applied_ts DESC, d.rowid DESC LIMIT ? OFFSET ?`,
    marketId, marketId, limit + 1, offset,
  );
  return send(
    c,
    paged(rows, limit, offset, (r) => ({
      id: String(r.id),
      market: String(r.market_symbol),
      poolId: String(r.pool_id),
      tick: Number(r.tick),
      spotDelta: String(r.spot_delta),
      prevHedge: String(r.prev_hedge),
      newHedge: String(r.new_hedge),
      originTs: Number(r.origin_ts),
      appliedTs: Number(r.applied_ts),
      latencySec: Number(r.latency_sec),
      txHash: String(r.tx_hash),
    })),
  );
});
