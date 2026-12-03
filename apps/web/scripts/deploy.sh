#!/usr/bin/env bash
# Deploys the Worker. The D1 ID and the Worker's vars come from one of two places:
# - By hand: the OpenTofu state in infra/. Run under `op run --env-file=infra/op.env`
#   so tofu can decrypt the state.
# - In CI: the env vars named in env_names, all four set. wrangler reads
#   CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment.
set -euo pipefail

web_dir=$(cd "$(dirname "$0")/.." && pwd)
infra_dir=$(cd "$web_dir/../../infra" && pwd)
config="$web_dir/wrangler.deploy.json"
trap 'rm -f "$config"' EXIT

env_names=(D1_DATABASE_ID ACCESS_TEAM_DOMAIN ACCESS_AUD INGEST_SERVICE_TOKEN_CLIENT_ID)
missing=()
for name in "${env_names[@]}"; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done

# Prints the four values as one JSON object keyed by env_names.
values() {
  if ((${#missing[@]} == 0)); then
    jq -n '{D1_DATABASE_ID: env.D1_DATABASE_ID, ACCESS_TEAM_DOMAIN: env.ACCESS_TEAM_DOMAIN,
      ACCESS_AUD: env.ACCESS_AUD, INGEST_SERVICE_TOKEN_CLIENT_ID: env.INGEST_SERVICE_TOKEN_CLIENT_ID}'
  elif ((${#missing[@]} == ${#env_names[@]})); then
    tofu -chdir="$infra_dir" output -json |
      jq '. as $out
        | def out($name): $out[$name].value // error("tofu output \($name) is missing. Run tofu apply first.");
        {
          D1_DATABASE_ID: out("d1_database_id"),
          ACCESS_TEAM_DOMAIN: out("access_team_domain"),
          ACCESS_AUD: out("access_application_aud"),
          INGEST_SERVICE_TOKEN_CLIENT_ID: out("service_token_client_id")
        }'
  else
    echo "deploy.sh: set all of ${env_names[*]} or none of them. Missing: ${missing[*]}" >&2
    return 1
  fi
}

# wrangler deploy replaces every var with the ones in the config it is given,
# so the generated config always carries all three.
values |
  jq --slurpfile base "$web_dir/wrangler.jsonc" '
    . as $v
    | $base[0]
    | (.d1_databases[] | select(.binding == "DB")).database_id = $v.D1_DATABASE_ID
    | .vars = ($v | del(.D1_DATABASE_ID))' >"$config"

cd "$web_dir"
pnpm run build
pnpm exec wrangler d1 migrations apply DB --remote --config "$config"
pnpm exec wrangler deploy --config "$config"
