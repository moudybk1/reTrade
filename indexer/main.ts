// Indexer + API in one process. Safe to kill at any time: the limit is enforced on-chain.
//
//   npm run indexer            (testnets)
//   LOCAL=1 npm run indexer    (against `npm run local`)
import { serve } from '@hono/node-server';
import { app } from './api.ts';
import { run } from './sync.ts';

const port = Number(process.env.PORT ?? 4000);
// Loopback only: in prod Caddy proxies /api/v1 from 127.0.0.1, so the API (and its per-IP limiter, which trusts
// Caddy's X-Forwarded-For) is never reachable directly. INDEXER_HOST=0.0.0.0 opens it to the LAN.
const hostname = process.env.INDEXER_HOST ?? '127.0.0.1';
serve({ fetch: app.fetch, port, hostname }, () => console.log(`API on http://${hostname}:${port}/api/v1`));
await run();
