#!/usr/bin/env bash
# Deploys the checked-out code to prod (https://retradex.xyz). Run on the VPS:
#   cd /opt/retrade && git pull origin main && bash deploy/deploy-vps.sh
# Prod runs as systemd services (deploy/systemd/*.service) behind Caddy (deploy/Caddyfile).
# Do not use PM2 here: it would start a second indexer on the same database.
set -euo pipefail
export PATH=/opt/node22/bin:$PATH
cd "$(dirname "${BASH_SOURCE[0]}")/.."

[ -f .env ] || { echo "Error: .env not found in $PWD (copy .env.example and fill it in)."; exit 1; }

echo "==> Installing dependencies..."
npm install --no-audit --no-fund
(cd web && npm install --no-audit --no-fund)

echo "==> Building Next.js production bundle..."
npm run build:web

echo "==> Syncing systemd units and restarting services..."
install -m 644 deploy/systemd/retrade-indexer.service deploy/systemd/retrade-web.service deploy/systemd/retrade-runner.service /etc/systemd/system/
systemctl daemon-reload
systemctl restart retrade-indexer retrade-web
# The demo bots sign bids, so they only run where the operator key is in .env.
if grep -q '^OPERATOR_PRIVATE_KEY=.' .env; then
  systemctl enable --quiet retrade-runner
  systemctl restart retrade-runner
  echo "Demo bots: $(systemctl is-active retrade-runner)"
fi

sleep 5
echo -n "Indexer health: "; curl -s http://127.0.0.1:4400/api/v1/health || echo "not ready yet"
echo; echo -n "Web HTTP status: "; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3400/

if [ -n "$(git status --porcelain)" ]; then
  echo "Warning: the deploy left local changes, which will block the next git pull:"; git status --short
fi
echo "Done. Logs: journalctl -u retrade-web -u retrade-indexer -f"
