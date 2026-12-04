#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f .env ]; then
  echo "Error: .env not found in $ROOT_DIR."
  echo "Copy .env.example to .env and set BASE_SEPOLIA_RPC, UNICHAIN_SEPOLIA_RPC, and NEXT_PUBLIC_API_URL=/api/v1."
  exit 1
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "Installing PM2 globally..."
  npm install -g pm2
fi

echo "==> Installing root dependencies..."
npm install --no-audit --no-fund

echo "==> Installing web dependencies..."
(cd web && npm install --no-audit --no-fund)

echo "==> Building Next.js production bundle..."
npm run build:web

echo "==> Starting / reloading PM2 processes..."
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save

echo "==> Waiting 3s for startup..."
sleep 3
echo -n "Indexer health: "
curl -s http://127.0.0.1:4000/api/v1/health || echo "not ready yet"
echo
echo -n "Web HTTP status: "
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/

echo ""
echo "Done! Check logs anytime with: pm2 logs"
