import { defineChain, keccak256, parseAbi, toHex } from 'viem';
import type { Address } from 'viem';
import { createConfig, http, injected } from 'wagmi';

export const LOCAL = process.env.NEXT_PUBLIC_LOCAL === '1';
export const API = process.env.NEXT_PUBLIC_API_URL!;
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL;
// In prod the landing page and the app live on separate hosts (see proxy.ts).
// Both unset (local dev): everything is served from one origin, links stay relative.
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? '';
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? '';
export const appHref = (path: string) => APP_URL + path;
export const TRADER = process.env.NEXT_PUBLIC_TRADER as Address;
export const OPERATOR = process.env.NEXT_PUBLIC_OPERATOR as Address;
export const ADDRESS = {
  registry: process.env.NEXT_PUBLIC_REGISTRY as Address,
  venue: process.env.NEXT_PUBLIC_VENUE as Address,
  guard: process.env.NEXT_PUBLIC_GUARD as Address,
  reactive: process.env.NEXT_PUBLIC_REACTIVE as Address,
  deltaVault: (process.env.NEXT_PUBLIC_DELTA_VAULT || '') as Address,
  deltaReactive: (process.env.NEXT_PUBLIC_DELTA_REACTIVE || '') as Address,
};
export const DEPLOYED = !!ADDRESS.guard;

/** Official Uniswap v4 PoolManager addresses (docs.uniswap.org). */
export const UNISWAP_V4 = {
  unichainPoolManager: '0x00b036b58a818b1bc34d502d3fe730db729e62ac' as Address,
  basePoolManager: '0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408' as Address,
  baseStateView: '0x571291b572ed32ce6751a2cb2486ebee8defb9b4' as Address,
} as const;

export const MARKETS = [
  { symbol: 'BTC-PERP', base: 'BTC', name: 'Bitcoin', id: keccak256(toHex('BTC-PERP')), defaultPrice: '59800' },
  { symbol: 'ETH-PERP', base: 'ETH', name: 'Ethereum', id: keccak256(toHex('ETH-PERP')), defaultPrice: '1665' },
  { symbol: 'SOL-PERP', base: 'SOL', name: 'Solana', id: keccak256(toHex('SOL-PERP')), defaultPrice: '72' },
] as const;
export type MarketInfo = (typeof MARKETS)[number];
export type MarketSymbol = MarketInfo['symbol'];
export const MARKET: MarketInfo = MARKETS[0];
export const STRATEGY_ID = { mm: 1, twap: 2, agentic: 3 } as const;

export const BASE = 84532;
export const UNICHAIN = 1301;
export const LASNA = 5318007;
export const CHAIN: Record<number, { name: string; short: string; explorer: string }> = {
  [BASE]: { name: 'Base Sepolia', short: 'Base', explorer: 'https://sepolia.basescan.org' },
  [UNICHAIN]: { name: 'Unichain Sepolia', short: 'Uni', explorer: 'https://sepolia.uniscan.xyz' },
  [LASNA]: { name: 'Reactive Lasna', short: 'Las', explorer: 'https://lasna.reactscan.net' },
};
export const CONTRACT_CHAIN = { registry: BASE, venue: UNICHAIN, guard: UNICHAIN, reactive: LASNA } as const;
/** Explorer URL, or null on local anvil where there is nothing to open. */
export const explorer = (chainId: number, kind: 'tx' | 'address', value: string) =>
  LOCAL ? null : `${CHAIN[chainId].explorer}/${kind}/${value}`;

const eth = { name: 'Ether', symbol: 'ETH', decimals: 18 };
const base = defineChain({ id: BASE, name: 'Base Sepolia', nativeCurrency: eth, rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_BASE_RPC!] } } });
const unichain = defineChain({ id: UNICHAIN, name: 'Unichain Sepolia', nativeCurrency: eth, rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_UNICHAIN_RPC!] } } });

// Wallet actions: setLimit on Base Sepolia; demo trade/fill/cancel/pause on Unichain Sepolia.
export const wagmi = createConfig({
  chains: [base, unichain],
  connectors: [injected()],
  transports: { [BASE]: http(), [UNICHAIN]: http() },
  ssr: true,
});

// Fixed gas for ExposureGuard.placeBid (max 341,865 in the Foundry gas report). A wallet estimate taken while
// the live-order list is empty undershoots if another bid lands first, and the bid reverts out of gas.
// Unused gas is refunded. Mirrors PLACE_BID_GAS in shared/config.ts.
export const PLACE_BID_GAS = 450_000n;

export const registryAbi = parseAbi([
  'function setLimit(bytes32 market, uint256 maxLong)',
  'function limits(address trader, bytes32 market) view returns (uint256 maxLong, uint256 nonce, uint256 updatedAt)',
]);
export const guardAbi = parseAbi([
  'function books(bytes32 market) view returns (uint256 limit, uint256 limitNonce, uint256 filled, uint256 open)',
  'function paused() view returns (bool)',
  'function placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty) returns (uint256 orderId, uint256 accepted)',
  'function cancelBid(uint256 orderId)',
  'function enforce(bytes32 market)',
  'function pause()',
  'function unpause()',
  'event Reserved(bytes32 indexed market, uint8 indexed strategy, uint256 indexed orderId, uint256 requested, uint256 accepted, uint256 remainingAfter, uint256 timestamp)',
  'event Rejected(bytes32 indexed market, uint8 indexed strategy, uint256 requested, uint256 limit, uint256 filled, uint256 open, uint256 timestamp)',
  'event Released(uint256 indexed orderId, bytes32 indexed market, uint256 releasedQty, uint8 reason, uint256 timestamp)',
]);
export const venueAbi = parseAbi([
  'function fill(uint256 orderId, uint256 qty) returns (uint256 filledTotal)',
  'function venueCancel(uint256 orderId)',
]);
export const deltaVaultAbi = parseAbi([
  'function netDeltaOf(bytes32 market) view returns (int256 netDelta, uint256 driftBps, bool needsRebalance)',
  'function positionOf(bytes32 market) view returns ((bytes32 poolId, uint256 liquidityUnits, uint160 sqrtPriceLowerX96, uint160 sqrtPriceUpperX96, uint160 lastSqrtPriceX96, int24 lastTick, uint256 spotDelta, uint256 shortHedge, int256 targetDelta, uint16 driftThresholdBps, uint256 rebalanceCount, uint256 lastRebalanceAt, uint256 totalDriftAbsorbed, bool active))',
]);
