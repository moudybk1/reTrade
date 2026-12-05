#!/usr/bin/env bash
# Asks for the Nansen API key (hidden input) and saves it as NANSEN_API_KEY in the local .env and, when
# DEPLOY_SSH is set, in the VPS .env. web/app/api/nansen reads that file on every request: no restart.
#
#   npm run nansen:key
#
# VPS target, from the environment or the local .env:
#   DEPLOY_SSH=root@your-vps        ssh destination (leave unset to save locally only)
#   DEPLOY_SSH_KEY=~/.ssh/id_x      optional identity file
#   DEPLOY_DIR=/opt/retrade         repo checkout on the VPS
# The key never goes on a command line: it travels over ssh stdin.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

from_env() { [ -f .env ] && grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- || true; }
DEPLOY_SSH="${DEPLOY_SSH:-$(from_env DEPLOY_SSH)}"
DEPLOY_SSH_KEY="${DEPLOY_SSH_KEY:-$(from_env DEPLOY_SSH_KEY)}"
DEPLOY_DIR="${DEPLOY_DIR:-$(from_env DEPLOY_DIR)}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/retrade}"
SITE_URL="${SITE_URL:-https://app.degentel.xyz}"

read -rs -p "Nansen API key (hidden): " KEY
echo
if [ -z "$KEY" ] || [[ "$KEY" =~ [[:space:]\"\'#] ]]; then
  echo "Nothing saved: the key is empty or has spaces, quotes or #." >&2
  exit 1
fi

# Replace any NANSEN_API_KEY line, keep everything else. `cat >` keeps the file's owner and mode.
save() {
  local file="$1" tmp
  tmp="$(mktemp)"
  { [ -f "$file" ] && grep -v '^NANSEN_API_KEY=' "$file" || true; } > "$tmp"
  printf 'NANSEN_API_KEY=%s\n' "$KEY" >> "$tmp"
  [ -f "$file" ] || (umask 077 && : > "$file")
  cat "$tmp" > "$file"
  rm -f "$tmp"
}

save .env
echo "Saved to .env (local)"

if [ -n "$DEPLOY_SSH" ]; then
  ssh_args=(-o BatchMode=yes -o ConnectTimeout=15)
  [ -n "$DEPLOY_SSH_KEY" ] && ssh_args+=(-i "${DEPLOY_SSH_KEY/#\~/$HOME}")
  printf '%s' "$KEY" | ssh "${ssh_args[@]}" "$DEPLOY_SSH" "set -e; KEY=\$(cat); f='$DEPLOY_DIR/.env'; t=\$(mktemp)
    { [ -f \"\$f\" ] && grep -v '^NANSEN_API_KEY=' \"\$f\" || true; } > \"\$t\"
    printf 'NANSEN_API_KEY=%s\n' \"\$KEY\" >> \"\$t\"
    [ -f \"\$f\" ] || (umask 077 && : > \"\$f\")
    cat \"\$t\" > \"\$f\"; rm -f \"\$t\""
  echo "Saved to $DEPLOY_DIR/.env on $DEPLOY_SSH"

  # One request to confirm the server sees it (spends one Nansen call; the route caches it for 15 min).
  status=$(curl -s -m 30 "$SITE_URL/api/nansen?coin=BTC" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log(j.configured?(j.error?'configured, but Nansen answered: '+j.error:'configured and working'):'not configured')}catch{console.log('no answer')}})")
  echo "Smart Money tab on $SITE_URL: $status"
else
  echo "DEPLOY_SSH is not set, so the VPS was not updated. Add DEPLOY_SSH=user@host to .env to save there too."
fi
