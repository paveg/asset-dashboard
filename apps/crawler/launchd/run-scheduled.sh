#!/bin/sh
# Runs one MoneyForward scrape and ingest. launchd starts it at 06:30 and 15:30.
# 1Password resolves the references in op-refs with the service account token,
# read from the login keychain unless the environment already holds one.
set -eu

crawler_dir=$(cd "$(dirname "$0")/.." && pwd)
keychain_service=asset-dashboard-op-service-account

if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]; then
  OP_SERVICE_ACCOUNT_TOKEN=$(security find-generic-password -s "$keychain_service" -w)
  export OP_SERVICE_ACCOUNT_TOKEN
fi

echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) start"
exec op run --env-file="$crawler_dir/op-refs" -- \
  node "$crawler_dir/src/run.ts" --source moneyforward "$@"
