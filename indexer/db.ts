import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { CHAINS, LOCAL, MARKETS, ROOT, deployments } from '../shared/config.ts';
import type { ChainKey, ContractName } from '../shared/config.ts';

const PATH = process.env.DATABASE_PATH ?? `${ROOT}indexer/${LOCAL ? 'data.local' : 'data'}.sqlite`;
export const d = deployments();
export const now = () => Math.floor(Date.now() / 1000);

function open(): DatabaseSync {
  const db = new DatabaseSync(PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  // Migrations: numbered SQL files, applied once each (PRAGMA user_version counts them).
  const files = readdirSync(`${ROOT}indexer/migrations`).sort();
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (const file of files.slice(user_version)) {
    db.exec('BEGIN');
    db.exec(readFileSync(`${ROOT}indexer/migrations/${file}`, 'utf8'));
    db.exec(`PRAGMA user_version = ${files.indexOf(file) + 1}; COMMIT`);
  }
  return db;
}

let handle = open();
// The file is a read copy of one deployment. After a redeploy it describes contracts that
// no longer matter, so start over and let the indexer rebuild from the new deploy blocks.
// (Compared by deploy time, not tx hash: a restarted local anvil reproduces the same hashes.)
const known = handle.prepare("SELECT value FROM meta WHERE key = 'deployedAt'").get() as { value: string } | undefined;
if (known && known.value !== String(d.deployedAt)) {
  console.log('Deployment changed: rebuilding the database from chain.');
  handle.close();
  for (const suffix of ['', '-wal', '-shm']) rmSync(PATH + suffix, { force: true });
  handle = open();
}
export const db = handle;

for (const key of Object.keys(CHAINS) as ChainKey[]) {
  const c = CHAINS[key];
  db.prepare('INSERT OR IGNORE INTO chains VALUES (?, ?, ?)').run(c.id, c.name, c.explorer);
}
for (const name of Object.keys(d.contracts) as ContractName[]) {
  const c = d.contracts[name];
  db.prepare('INSERT OR IGNORE INTO contracts VALUES (?, ?, ?, ?, ?)').run(
    name,
    CHAINS[c.chain].id,
    c.address.toLowerCase(),
    c.deployBlock,
    c.deployTx,
  );
  db.prepare('INSERT OR IGNORE INTO sync_cursors VALUES (?, ?, ?)').run(name, c.deployBlock - 1, 0);
}
db.prepare("INSERT OR IGNORE INTO meta VALUES ('deployedAt', ?)").run(String(d.deployedAt));
for (const m of MARKETS) {
  db.prepare('INSERT OR IGNORE INTO markets VALUES (?, ?)').run(m.id, m.symbol);
  db.prepare("INSERT OR IGNORE INTO exposure VALUES (?, '0', 0, '0', '0', 0, 0)").run(m.id);
}

/** Runs fn inside one SQLite transaction. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
