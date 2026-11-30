// Indexer + API in one process. Safe to kill at any time: the limit is enforced on-chain.
//
//   npm run indexer            (testnets)
//   LOCAL=1 npm run indexer    (against `npm run local`)
import { serve } from '@hono/node-server';
import { app } from './api.ts';
import { run } from './sync.ts';

const port = Number(process.env.PORT ?? 4000);
serve({ fetch: app.fetch, port }, () => console.log(`API on http://localhost:${port}/api/v1`));
await run();
