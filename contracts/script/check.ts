// Pre-flight check before deploying or running against the real testnets.
// Verifies .env keys, RPC reachability + chain IDs, and wallet balances on all 3 chains.
// Never prints private keys.
//
//   npm run check:testnet
import { existsSync } from 'node:fs';
import { formatEther, parseEther } from 'viem';
import { CHAINS, DEPLOYMENTS_PATH, LOCAL, ROOT, account, publicClient, rpcUrl } from '../../shared/config.ts';
import type { ChainKey } from '../../shared/config.ts';

if (LOCAL) {
  console.log('LOCAL=1 is set; pre-flight check is for real testnets. Unset LOCAL to check testnet readiness.');
  process.exit(0);
}

const envPath = `${ROOT}.env`;
let ok = true;
const pass = (msg: string) => console.log(`  [OK]   ${msg}`);
const warn = (msg: string) => console.log(`  [WARN] ${msg}`);
const fail = (msg: string) => {
  ok = false;
  console.log(`  [FAIL] ${msg}`);
};

console.log('1. Environment & wallets');
if (!existsSync(envPath)) {
  fail('.env not found at repo root. Copy .env.example to .env and fill in your RPCs and testnet keys.');
} else {
  pass('.env file found');
}

const wallets: Partial<Record<'deployer' | 'operator' | 'taker', `0x${string}`>> = {};
for (const role of ['deployer', 'operator', 'taker'] as const) {
  try {
    const a = account(role);
    wallets[role] = a.address;
    pass(`${role.padEnd(8)} ${a.address}`);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

console.log('\n2. RPC endpoints & chain IDs');
const clients: Partial<Record<ChainKey, ReturnType<typeof publicClient>>> = {};
for (const key of ['base', 'unichain', 'lasna'] as ChainKey[]) {
  const c = CHAINS[key];
  // Host only: provider RPC URLs carry the API key in the path or query.
  const url = (() => {
    try {
      return new URL(rpcUrl(key)).host;
    } catch {
      return 'invalid URL';
    }
  })();
  const client = publicClient(key);
  try {
    const [chainId, block] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    if (chainId !== c.id) {
      fail(`${c.name} (${url}) returned chainId ${chainId}, expected ${c.id}`);
    } else {
      clients[key] = client;
      pass(`${c.name.padEnd(16)} chainId=${chainId}  head=#${block}  (${url})`);
    }
  } catch (e) {
    fail(`${c.name} (${url}) unreachable: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
  }
}

console.log('\n3. Wallet balances');
const guardFund = parseEther(process.env.GUARD_FUND_ETH ?? '0.02');
const reactiveFund = parseEther(process.env.REACTIVE_FUND_REACT ?? '1');

async function checkBal(chain: ChainKey, role: 'deployer' | 'operator' | 'taker', minWei: bigint, symbol: string, hint?: string) {
  const addr = wallets[role];
  const client = clients[chain];
  if (!addr || !client) return;
  const bal = await client.getBalance({ address: addr });
  const label = `${role.padEnd(8)} on ${CHAINS[chain].name.padEnd(16)} ${formatEther(bal)} ${symbol}`;
  if (bal < minWei) {
    fail(`${label} (need >= ${formatEther(minWei)} ${symbol}${hint ? `; ${hint}` : ''})`);
  } else {
    pass(label);
  }
}

await checkBal('base', 'deployer', parseEther('0.002'), 'ETH');
await checkBal('unichain', 'deployer', guardFund + parseEther('0.005'), 'ETH');
await checkBal(
  'lasna',
  'deployer',
  reactiveFund + parseEther('0.1'),
  'lREACT',
  'send Base Sepolia ETH to Reactive faucet 0x2afaFD298b23b62760711756088F75B7409f5967',
);
await checkBal('unichain', 'operator', parseEther('0.001'), 'ETH');
await checkBal('unichain', 'taker', parseEther('0.001'), 'ETH');

console.log('\n4. Artifacts & deployment state');
if (existsSync(`${ROOT}contracts/out/ExposureGuard.sol/ExposureGuard.json`)) {
  pass('Contract artifacts built (contracts/out/)');
} else {
  fail('Contract artifacts missing. Run `npm run build:contracts` first.');
}

if (existsSync(DEPLOYMENTS_PATH)) {
  warn(`deployments.json already exists (${DEPLOYMENTS_PATH}). Pass --force to redeploy.`);
} else {
  pass('No deployments.json yet — ready for fresh `npm run deploy`');
}

console.log('');
if (!ok) {
  console.log('Pre-flight check FAILED. Fix the [FAIL] items above before running `npm run deploy`.');
  process.exit(1);
}
console.log('All pre-flight checks PASSED! Next steps:');
console.log('  1. npm run deploy');
console.log('  2. npm run demo');
console.log('  3. npm run indexer');
console.log('  4. npm run build:web && npm run web');
