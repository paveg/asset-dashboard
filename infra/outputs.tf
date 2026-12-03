output "worker_url" {
  description = "URL of the Worker on workers.dev. The crawler's ASSET_DASHBOARD_URL."
  value       = "https://${local.worker_hostname}"
}

output "d1_database_id" {
  description = "database_id of the DB binding."
  value       = cloudflare_d1_database.db.id
}

output "access_team_domain" {
  description = "The Worker's ACCESS_TEAM_DOMAIN."
  value       = "https://${data.cloudflare_zero_trust_organization.team.auth_domain}"
}

output "access_application_aud" {
  description = "The Worker's ACCESS_AUD."
  value       = cloudflare_zero_trust_access_application.dashboard.aud
}

output "service_token_client_id" {
  description = "The Worker's INGEST_SERVICE_TOKEN_CLIENT_ID and the crawler's CF_ACCESS_CLIENT_ID."
  value       = cloudflare_zero_trust_access_service_token.crawler.client_id
}

output "service_token_client_secret" {
  description = "The crawler's CF_ACCESS_CLIENT_SECRET. Store it in 1Password only."
  value       = cloudflare_zero_trust_access_service_token.crawler.client_secret
  sensitive   = true
}

output "account_id" {
  description = "Cloudflare account ID. CLOUDFLARE_ACCOUNT_ID of the deploy job."
  value       = var.account_id
}

output "deploy_api_token" {
  description = "API token the deploy job runs wrangler with. CLOUDFLARE_API_TOKEN of the deploy job."
  value       = cloudflare_account_token.deploy.value
  sensitive   = true
}
