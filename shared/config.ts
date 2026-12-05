import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, http, keccak256, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** LOCAL=1 targets three anvil nodes started by `npm run local` instead of the testnets. */
export const LOCAL = process.env.LOCAL === '1';
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEPLOYMENTS_PATH = ROOT + (LOCAL ? 'deployments.local.json' : 'deployments.json');
export const LOOP_PATH = ROOT + (LOCAL ? 'LOOP.local.md' : 'LOOP.md');

export const MARKETS = [
  { symbol: 'BTC-PERP', id: keccak256(toHex('BTC-PERP')), defaultPrice: 60_000n },
  { symbol: 'ETH-PERP', id: keccak256(toHex('ETH-PERP')), defaultPrice: 3_200n },
  { symbol: 'SOL-PERP', id: keccak256(toHex('SOL-PERP')), defaultPrice: 180n },
] as const;

export const MARKET_SYMBOL = MARKETS[0].symbol;
export const MARKET_ID = MARKETS[0].id;
export const STRATEGY = { mm: 1, twap: 2, agentic: 3 } as const;
export type Strategy = keyof typeof STRATEGY;
export const STRATEGY_NAME: Record<number, Strategy> = { 1: 'mm', 2: 'twap', 3: 'agentic' };

// Fixed gas for ExposureGuard.placeBid (max 341,865 in the Foundry gas report). An estimate taken while the
// live-order list is empty undershoots once other bids land first, and those bids revert out of gas.
// Unused gas is refunded, so the headroom costs nothing.
export const PLACE_BID_GAS = 450_000n;

export type ChainKey = 'base' | 'unichain' | 'lasna';
type ChainInfo = { id: number; name: string; explorer: string; envVar: string; publicRpc: string; localPort: number };

export const CHAINS: Record<ChainKey, ChainInfo> = {
  base: {
    id: 84532,
    name: 'Base Sepolia',
    explorer: 'https://sepolia.basescan.org',
    envVar: 'BASE_SEPOLIA_RPC',
    publicRpc: 'https://sepolia.base.org',
    localPort: 8545,
  },
  unichain: {
    id: 1301,
    name: 'Unichain Sepolia',
    explorer: 'https://sepolia.uniscan.xyz',
    envVar: 'UNICHAIN_SEPOLIA_RPC',
    publicRpc: 'https://sepolia.unichain.org',
    localPort: 8546,
  },
  lasna: {
    id: 5318007,
    name: 'Reactive Lasna',
    explorer: 'https://lasna.reactscan.net',
    envVar: 'LASNA_RPC',
    publicRpc: 'https://lasna-rpc.rnk.dev/',
    localPort: 8547,
  },
};

export const CHAIN_BY_ID = Object.fromEntries(
  (Object.keys(CHAINS) as ChainKey[]).map((k) => [CHAINS[k].id, k]),
) as Record<number, ChainKey>;

export function rpcUrl(key: ChainKey): string {
  const c = CHAINS[key];
  return LOCAL ? `http://127.0.0.1:${c.localPort}` : process.env[c.envVar] || c.publicRpc;
}

function chain(key: ChainKey) {
  const c = CHAINS[key];
  return defineChain({
    id: c.id,
    name: c.name,
    nativeCurrency: { name: 'Ether', symbol: key === 'lasna' ? 'lREACT' : 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl(key)] } },
  });
}

export function publicClient(key: ChainKey) {
  return createPublicClient({ chain: chain(key), transport: http(), pollingInterval: LOCAL ? 200 : 1000 });
}
export type Public = ReturnType<typeof publicClient>;

// Anvil's published dev keys. Local only; real runs read keys from .env.
const ANVIL_KEYS: Record<Role, Hex> = {
  deployer: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  operator: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  taker: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  relay: '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
};
export type Role = 'deployer' | 'operator' | 'taker' | 'relay';

export function account(role: Role) {
  if (LOCAL) return privateKeyToAccount(ANVIL_KEYS[role]);
  const name = `${role.toUpperCase()}_PRIVATE_KEY`;
  const key = process.env[name];
  if (!key) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return privateKeyToAccount(key as Hex);
}

export function walletClient(key: ChainKey, role: Role) {
  return createWalletClient({ chain: chain(key), transport: http(), account: account(role) });
}

export type ContractName = 'registry' | 'venue' | 'guard' | 'reactive';
export type Deployed = { chain: ChainKey; address: Address; deployBlock: number; deployTx: Hex };
export type Deployments = {
  contracts: Record<ContractName, Deployed>;
  /** Optional delta-neutral extension: the reactive watches PoolManager.Swap for poolId.
   *  demoPool: DemoPoolSwapper that owns and moves that pool (testnet demo, `--demo-pool`). */
  delta?: { vault: Deployed; reactive: Deployed; poolManager: Address; poolId: Hex; demoPool?: Deployed };
  trader: Address;
  operator: Address;
  /** Callback proxy on Unichain Sepolia; MockSystem address on local anvil. */
  callbackProxy: Address;
  /** Unix ms of the deploy. Tells the indexer its database belongs to an older deployment. */
  deployedAt: number;
};

export function deployments(): Deployments {
  if (!existsSync(DEPLOYMENTS_PATH)) {
    throw new Error(`${DEPLOYMENTS_PATH} not found. Run ${LOCAL ? '`npm run local`' : '`npm run deploy`'} first.`);
  }
  return JSON.parse(readFileSync(DEPLOYMENTS_PATH, 'utf8'));
}

export const txUrl = (key: ChainKey, hash: string) => `${CHAINS[key].explorer}/tx/${hash}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
