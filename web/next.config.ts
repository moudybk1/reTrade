import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

// Read public NEXT_PUBLIC_* keys from the repo root .env if present (never private keys).
function readRootPublicEnv(): Record<string, string> {
  const envFile = path.join(__dirname, '..', '.env');
  if (!existsSync(envFile)) return {};
  const out: Record<string, string> = {};
  for (const raw of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key.startsWith('NEXT_PUBLIC_')) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val) out[key] = val;
  }
  return out;
}

const rootPub = readRootPublicEnv();
const pub = (k: string, fallback: string) => process.env[k] || rootPub[k] || fallback;

// Addresses come from the deployments file at the repo root. LOCAL=1 points the web at
// `npm run local` (three anvil nodes) instead of the testnets.
const local = process.env.LOCAL === '1';
const file = path.join(__dirname, '..', local ? 'deployments.local.json' : 'deployments.json');
const d = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;

const nextConfig: NextConfig = {
  turbopack: { root: __dirname },
  // Everything here ends up in the browser bundle: public addresses and URLs only.
  // The RPC URLs are deliberately not taken from BASE_SEPOLIA_RPC / UNICHAIN_SEPOLIA_RPC,
  // which may carry a provider key; set NEXT_PUBLIC_*_RPC to a URL that is safe to publish.
  env: {
    NEXT_PUBLIC_LOCAL: local ? '1' : '',
    NEXT_PUBLIC_API_URL: pub('NEXT_PUBLIC_API_URL', 'http://localhost:4000/api/v1'),
    NEXT_PUBLIC_BASE_RPC: local ? 'http://127.0.0.1:8545' : pub('NEXT_PUBLIC_BASE_RPC', 'https://sepolia.base.org'),
    NEXT_PUBLIC_UNICHAIN_RPC: local ? 'http://127.0.0.1:8546' : pub('NEXT_PUBLIC_UNICHAIN_RPC', 'https://sepolia.unichain.org'),
    NEXT_PUBLIC_REGISTRY: d?.contracts.registry.address ?? '',
    NEXT_PUBLIC_VENUE: d?.contracts.venue.address ?? '',
    NEXT_PUBLIC_GUARD: d?.contracts.guard.address ?? '',
    NEXT_PUBLIC_REACTIVE: d?.contracts.reactive.address ?? '',
    NEXT_PUBLIC_DELTA_VAULT: d?.delta?.vault?.address ?? '',
    NEXT_PUBLIC_DELTA_REACTIVE: d?.delta?.reactive?.address ?? '',
    NEXT_PUBLIC_TRADER: d?.trader ?? '',
    NEXT_PUBLIC_OPERATOR: d?.operator ?? '',
    NEXT_PUBLIC_SITE_URL: pub('NEXT_PUBLIC_SITE_URL', ''),
    NEXT_PUBLIC_APP_URL: pub('NEXT_PUBLIC_APP_URL', ''),
    NEXT_PUBLIC_REPO_URL: pub('NEXT_PUBLIC_REPO_URL', 'https://github.com/moudybk1/reTrade'),
  },
  // The Markets page was folded into the terminal's market switcher; keep old links working.
  async redirects() {
    return [{ source: '/markets', destination: '/trade', permanent: true }];
  },
  // Standard browser security headers. A script-src policy is not set yet: it needs
  // nonces for Next's inline bootstrap and a trial run with wallet extensions.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
    ];
  },
};

export default nextConfig;
