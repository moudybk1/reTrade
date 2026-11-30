import { defineChain, keccak256, parseAbi, toHex } from 'viem';
import type { Address } from 'viem';
import { createConfig, http, injected } from 'wagmi';

export const LOCAL = process.env.NEXT_PUBLIC_LOCAL === '1';
export const API = process.env.NEXT_PUBLIC_API_URL!;
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL;
export const TRADER = process.env.NEXT_PUBLIC_TRADER as Address;
export const ADDRESS = {
  registry: process.env.NEXT_PUBLIC_REGISTRY as Address,
  venue: process.env.NEXT_PUBLIC_VENUE as Address,
  guard: process.env.NEXT_PUBLIC_GUARD as Address,
  reactive: process.env.NEXT_PUBLIC_REACTIVE as Address,
};
export const DEPLOYED = !!ADDRESS.guard;

export const MARKET = { symbol: 'BTC-PERP', id: keccak256(toHex('BTC-PERP')) };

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

// The only wallet action in this app is setLimit on the registry. No approvals, no message signing.
export const wagmi = createConfig({
  chains: [base, unichain],
  connectors: [injected()],
  transports: { [BASE]: http(), [UNICHAIN]: http() },
  ssr: true,
});

export const registryAbi = parseAbi([
  'function setLimit(bytes32 market, uint256 maxLong)',
  'function limits(address trader, bytes32 market) view returns (uint256 maxLong, uint256 nonce, uint256 updatedAt)',
]);
export const guardAbi = parseAbi([
  'function books(bytes32 market) view returns (uint256 limit, uint256 limitNonce, uint256 filled, uint256 open)',
]);
