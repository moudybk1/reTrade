#!/usr/bin/env bash
# Verifies the deployed contracts (deployments.json, incl. the delta extension) on the block explorers.
#
#   bash contracts/script/verify.sh            # keyless: Blockscout (Base, Unichain) + Sourcify (Lasna)
#   ETHERSCAN_API_KEY in .env                  # also: Basescan + Uniscan through the Etherscan v2 API
#
# The contracts were deployed from commit DEPLOYED_REF. Later commits only changed comments in
# ExposureGuard.sol, which changes the metadata hash, so the sources are taken from that commit
# to get a full (not partial) match. Constructor args are read back from the deploy txs.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEPLOYED_REF="${DEPLOYED_REF:-3cc47bf}"
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi

BASE_RPC="${BASE_SEPOLIA_RPC:-https://sepolia.base.org}"
UNI_RPC="${UNICHAIN_SEPOLIA_RPC:-https://sepolia.unichain.org}"
LASNA_RPC="${LASNA_RPC:-https://lasna-rpc.rnk.dev/}"

# Source tree as deployed. lib/ is git submodules, not in the archive: link the local checkout.
SRC="$(mktemp -d)"
trap 'rm -rf "$SRC"' EXIT
git -C "$ROOT" archive "$DEPLOYED_REF" contracts | tar -x -C "$SRC"
rm -rf "$SRC/contracts/lib" && ln -s "$ROOT/contracts/lib" "$SRC/contracts/lib"
(cd "$SRC/contracts" && forge build -q --skip test --skip script)

addr() { jq -r ".contracts.$1.address" "$ROOT/deployments.json"; }
dtx() { jq -r ".contracts.$1.deployTx" "$ROOT/deployments.json"; }

# Constructor args = deploy tx input minus the creation bytecode.
ctor_args() { # name rpc tx
  local code input
  code="$(jq -r .bytecode.object "$SRC/contracts/out/$1.sol/$1.json")"
  input="$(cast tx "$3" input --rpc-url "$2")"
  [ "${input:0:${#code}}" = "$code" ] || { echo "$1: deploy tx input does not start with the $DEPLOYED_REF bytecode" >&2; exit 1; }
  echo "0x${input:${#code}}"
}

verify() { # key name chainId rpc verifier [verifier-url]
  local key=$1 name=$2 chain=$3 rpc=$4 verifier=$5 url=${6:-} args
  args="$(ctor_args "$name" "$rpc" "$(dtx "$key")")"
  local cmd=(forge verify-contract --root "$SRC/contracts" --chain "$chain" --verifier "$verifier" --watch
    --compiler-version 0.8.29 --num-of-optimizations 200)
  [ -n "$url" ] && cmd+=(--verifier-url "$url")
  [ "$args" != "0x" ] && cmd+=(--constructor-args "$args")
  echo "== $name ($verifier, chain $chain) $(addr "$key")"
  # Key goes through the environment (forge reads ETHERSCAN_API_KEY), never on the command line.
  "${cmd[@]}" "$(addr "$key")" "src/$name.sol:$name" || echo "!! $name on $verifier failed (already verified?)"
}

verify registry LimitRegistry    84532   "$BASE_RPC"  blockscout https://base-sepolia.blockscout.com/api/
verify venue    DemoVenue        1301    "$UNI_RPC"   blockscout https://unichain-sepolia.blockscout.com/api/
verify guard    ExposureGuard    1301    "$UNI_RPC"   blockscout https://unichain-sepolia.blockscout.com/api/
verify reactive ExposureReactive 5318007 "$LASNA_RPC" sourcify

# Delta extension: deployed later (deploy --delta-only), from the working tree, so it is built from
# DELTA_ROOT (default: this checkout's contracts/) instead of DEPLOYED_REF.
if [ -n "$(jq -r '.delta.vault.address // empty' "$ROOT/deployments.json")" ]; then
  DROOT="${DELTA_ROOT:-$ROOT/contracts}"
  (cd "$DROOT" && forge build -q --skip test --skip script)
  dverify() { # key name chainId rpc verifier [verifier-url]
    local key=$1 name=$2 chain=$3 rpc=$4 verifier=$5 url=${6:-} a code input args
    a="$(jq -r ".delta.$key.address" "$ROOT/deployments.json")"
    code="$(jq -r .bytecode.object "$DROOT/out/$name.sol/$name.json")"
    input="$(cast tx "$(jq -r ".delta.$key.deployTx" "$ROOT/deployments.json")" input --rpc-url "$rpc")"
    [ "${input:0:${#code}}" = "$code" ] || { echo "!! $name: deploy tx does not start with the $DROOT bytecode" >&2; return 0; }
    args="0x${input:${#code}}"
    local cmd=(forge verify-contract --root "$DROOT" --chain "$chain" --verifier "$verifier" --watch
      --compiler-version 0.8.29 --num-of-optimizations 200)
    [ -n "$url" ] && cmd+=(--verifier-url "$url")
    [ "$args" != "0x" ] && cmd+=(--constructor-args "$args")
    echo "== $name ($verifier, chain $chain) $a"
    "${cmd[@]}" "$a" "src/$name.sol:$name" || echo "!! $name on $verifier failed (already verified?)"
  }
  [ -n "$(jq -r '.delta.demoPool.address // empty' "$ROOT/deployments.json")" ] &&
    dverify demoPool DemoPoolSwapper 1301 "$UNI_RPC" blockscout https://unichain-sepolia.blockscout.com/api/
  dverify vault    DeltaNeutralVault    1301    "$UNI_RPC"   blockscout https://unichain-sepolia.blockscout.com/api/
  dverify reactive UniswapDeltaReactive 5318007 "$LASNA_RPC" sourcify
fi

if [ -n "${ETHERSCAN_API_KEY:-}" ]; then
  verify registry LimitRegistry 84532 "$BASE_RPC" etherscan
  verify venue    DemoVenue     1301  "$UNI_RPC"  etherscan
  verify guard    ExposureGuard 1301  "$UNI_RPC"  etherscan
  if [ -n "$(jq -r '.delta.vault.address // empty' "$ROOT/deployments.json")" ]; then
    [ -n "$(jq -r '.delta.demoPool.address // empty' "$ROOT/deployments.json")" ] &&
      dverify demoPool DemoPoolSwapper 1301 "$UNI_RPC" etherscan
    dverify vault DeltaNeutralVault 1301 "$UNI_RPC" etherscan
  fi
else
  echo "ETHERSCAN_API_KEY not set: skipped Basescan and Uniscan (one Etherscan v2 key covers both)."
fi
