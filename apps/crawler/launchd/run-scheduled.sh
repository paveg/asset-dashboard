#!/bin/sh
# Runs one MoneyForward scrape and ingest. launchd starts it at 00:30, 07:00,
# 12:30 and 18:30 local time, and runs a slot missed while the Mac slept on wake.
# MoneyForward is down from 01:00 to 06:00 JST, so a run that lands there
# exits 0 without crawling.
# 1Password resolves the references in op-refs with the service account token,
# read from the login keychain unless the environment already holds one.
set -eu

crawler_dir=$(cd "$(dirname "$0")/.." && pwd)
keychain_service=asset-dashboard-op-service-account

case $(TZ=Asia/Tokyo date +%H) in
  01 | 02 | 03 | 04 | 05)
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) skipped: moneyforward downtime"
    exit 0
    ;;
esac

if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]; then
  OP_SERVICE_ACCOUNT_TOKEN=$(security find-generic-password -s "$keychain_service" -w)
  export OP_SERVICE_ACCOUNT_TOKEN
fi

echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) start"
exec op run --env-file="$crawler_dir/op-refs" -- \
  node "$crawler_dir/src/run.ts" --source moneyforward "$@"
