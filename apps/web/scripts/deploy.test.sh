#!/usr/bin/env bash
# Runs deploy.sh against fake tofu and pnpm, and checks the wrangler config it hands to wrangler.
set -euo pipefail

scripts_dir=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/bin"
cat >"$work/bin/tofu" <<'EOF'
#!/usr/bin/env bash
echo "tofu $*" >>"$FAKE_LOG"
cat "$FAKE_TOFU_OUTPUT"
EOF
# Records each call and keeps a copy of the config passed to wrangler deploy.
cat >"$work/bin/pnpm" <<'EOF'
#!/usr/bin/env bash
echo "pnpm $*" >>"$FAKE_LOG"
if [[ "$*" == "exec wrangler deploy --config "* ]]; then cp "${@: -1}" "$FAKE_DEPLOYED_CONFIG"; fi
EOF
chmod +x "$work/bin/tofu" "$work/bin/pnpm"

failures=0
fail() {
  echo "FAIL: $case_name: $*" >&2
  failures=$((failures + 1))
}

# Runs deploy.sh with only the given env vars set, plus PATH and the fakes' files.
run_deploy() {
  rm -f "$work/log" "$work/deployed.json" "$work/stderr"
  touch "$work/log"
  env -i PATH="$work/bin:$PATH" HOME="$HOME" FAKE_LOG="$work/log" \
    FAKE_TOFU_OUTPUT="$work/tofu-output.json" FAKE_DEPLOYED_CONFIG="$work/deployed.json" \
    "$@" "$scripts_dir/deploy.sh" 2>"$work/stderr" >/dev/null
}

expect_config() {
  local expected=$1
  if [[ ! -f "$work/deployed.json" ]]; then
    fail "wrangler deploy was not called"
    return
  fi
  local actual
  actual=$(jq -c '{database_id: (.d1_databases[] | select(.binding == "DB")).database_id, vars}' "$work/deployed.json")
  [[ "$actual" == "$expected" ]] || fail "config was $actual, want $expected"
  [[ $(jq -r .name "$work/deployed.json") == asset-dashboard ]] || fail "config lost the base wrangler.jsonc"
}

expect_wrangler_calls() {
  local expected=$1
  local actual
  actual=$(grep '^pnpm' "$work/log" | sed 's/--config .*/--config/' || true)
  [[ "$actual" == "$expected" ]] || fail "pnpm calls were
$actual
want
$expected"
}

deploy_calls='pnpm run build
pnpm exec wrangler d1 migrations apply DB --remote --config
pnpm exec wrangler deploy --config'

case_name="env vars"
echo '{}' >"$work/tofu-output.json"
run_deploy D1_DATABASE_ID=db-env ACCESS_TEAM_DOMAIN=https://team.example ACCESS_AUD=aud-env \
  INGEST_SERVICE_TOKEN_CLIENT_ID=client-env || fail "exited non-zero: $(cat "$work/stderr")"
expect_config '{"database_id":"db-env","vars":{"ACCESS_TEAM_DOMAIN":"https://team.example","ACCESS_AUD":"aud-env","INGEST_SERVICE_TOKEN_CLIENT_ID":"client-env"}}'
expect_wrangler_calls "$deploy_calls"
grep -q '^tofu' "$work/log" && fail "called tofu"

case_name="tofu output"
cat >"$work/tofu-output.json" <<'EOF'
{
  "d1_database_id": { "value": "db-tofu" },
  "access_team_domain": { "value": "https://tofu.example" },
  "access_application_aud": { "value": "aud-tofu" },
  "service_token_client_id": { "value": "client-tofu" }
}
EOF
run_deploy || fail "exited non-zero: $(cat "$work/stderr")"
expect_config '{"database_id":"db-tofu","vars":{"ACCESS_TEAM_DOMAIN":"https://tofu.example","ACCESS_AUD":"aud-tofu","INGEST_SERVICE_TOKEN_CLIENT_ID":"client-tofu"}}'
expect_wrangler_calls "$deploy_calls"

case_name="some env vars"
run_deploy D1_DATABASE_ID=db-env ACCESS_AUD=aud-env && fail "exited zero"
grep -q 'Missing: ACCESS_TEAM_DOMAIN INGEST_SERVICE_TOKEN_CLIENT_ID' "$work/stderr" ||
  fail "stderr does not name the missing vars: $(cat "$work/stderr")"
expect_wrangler_calls ""

case_name="tofu output missing a value"
echo '{"d1_database_id": {"value": "db-tofu"}}' >"$work/tofu-output.json"
run_deploy && fail "exited zero"
grep -q 'access_team_domain is missing' "$work/stderr" || fail "stderr: $(cat "$work/stderr")"
expect_wrangler_calls ""

[[ ! -e "$scripts_dir/../wrangler.deploy.json" ]] || fail "left wrangler.deploy.json behind"

if ((failures > 0)); then
  exit 1
fi
echo "deploy.test.sh: all cases passed"
