#!/usr/bin/env bash
# Copies the deploy job's settings from the OpenTofu state into the GitHub
# environment `production`, creating the environment if it is missing.
# Run it after the first tofu apply and after every apply that changes an output:
#   op run --env-file=infra/op.env -- infra/scripts/sync-github-deploy.sh
# Values go to gh on stdin, never as arguments, and are never printed.
set -euo pipefail

infra_dir=$(cd "$(dirname "$0")/.." && pwd)
environment=production
repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

outputs=$(tofu -chdir="$infra_dir" output -json)

# Prints one tofu output, failing when it is missing or empty.
output() {
  printf '%s' "$outputs" |
    jq -er --arg name "$1" '.[$name].value // empty' ||
    {
      echo "sync-github-deploy.sh: tofu output $1 is missing. Run tofu apply first." >&2
      return 1
    }
}

# Reads every value before writing any, so a missing output leaves GitHub untouched.
cloudflare_api_token=$(output deploy_api_token)
ingest_service_token_client_id=$(output service_token_client_id)
cloudflare_account_id=$(output account_id)
d1_database_id=$(output d1_database_id)
access_team_domain=$(output access_team_domain)
access_aud=$(output access_application_aud)

# Only workflow runs on main can use the environment, and so its secrets.
gh api --method PUT "repos/$repo/environments/$environment" \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true' >/dev/null
if ! gh api "repos/$repo/environments/$environment/deployment-branch-policies" \
  --jq '.branch_policies[] | select(.type == "branch") | .name' | grep -qx main; then
  gh api --method POST "repos/$repo/environments/$environment/deployment-branch-policies" \
    -f name=main -f type=branch >/dev/null
fi
echo "Environment $environment of $repo accepts deployments from main only."

printf '%s' "$cloudflare_api_token" | gh secret set CLOUDFLARE_API_TOKEN --env "$environment" --repo "$repo"
printf '%s' "$ingest_service_token_client_id" |
  gh secret set INGEST_SERVICE_TOKEN_CLIENT_ID --env "$environment" --repo "$repo"
printf '%s' "$cloudflare_account_id" | gh variable set CLOUDFLARE_ACCOUNT_ID --env "$environment" --repo "$repo"
printf '%s' "$d1_database_id" | gh variable set D1_DATABASE_ID --env "$environment" --repo "$repo"
printf '%s' "$access_team_domain" | gh variable set ACCESS_TEAM_DOMAIN --env "$environment" --repo "$repo"
printf '%s' "$access_aud" | gh variable set ACCESS_AUD --env "$environment" --repo "$repo"
