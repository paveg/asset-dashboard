#!/usr/bin/env bash
# Deploys the Worker with values from the OpenTofu state in infra/.
# Run it under `op run --env-file=infra/op.env` so tofu can decrypt the state.
set -euo pipefail

web_dir=$(cd "$(dirname "$0")/.." && pwd)
infra_dir=$(cd "$web_dir/../../infra" && pwd)
config="$web_dir/wrangler.deploy.json"
trap 'rm -f "$config"' EXIT

# wrangler deploy replaces every var with the ones in the config it is given,
# so the generated config always carries all three.
tofu -chdir="$infra_dir" output -json |
  jq --slurpfile base "$web_dir/wrangler.jsonc" '
    . as $out
    | def out($name): $out[$name].value // error("tofu output \($name) is missing. Run tofu apply first.");
    $base[0]
    | (.d1_databases[] | select(.binding == "DB")).database_id = out("d1_database_id")
    | .vars = {
        ACCESS_TEAM_DOMAIN: out("access_team_domain"),
        ACCESS_AUD: out("access_application_aud"),
        INGEST_SERVICE_TOKEN_CLIENT_ID: out("service_token_client_id")
      }' >"$config"

cd "$web_dir"
pnpm run build
pnpm exec wrangler d1 migrations apply DB --remote --config "$config"
pnpm exec wrangler deploy --config "$config"
