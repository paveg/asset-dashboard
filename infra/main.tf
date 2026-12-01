locals {
  wrangler        = jsondecode(file("${path.module}/../apps/web/wrangler.jsonc"))
  worker_hostname = "${local.wrangler.name}.${var.workers_subdomain}.workers.dev"
  d1_name         = one([for db in local.wrangler.d1_databases : db.database_name if db.binding == "DB"])
}

data "cloudflare_zero_trust_organization" "team" {
  account_id = var.account_id
}

resource "cloudflare_d1_database" "db" {
  account_id = var.account_id
  name       = local.d1_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zero_trust_access_identity_provider" "google" {
  account_id = var.account_id
  name       = "Google"
  type       = "google"

  config = {
    client_id     = var.google_client_id
    client_secret = var.google_client_secret
    pkce_enabled  = true
  }
}

resource "cloudflare_zero_trust_access_service_token" "crawler" {
  account_id = var.account_id
  name       = "${local.wrangler.name} crawler"
}

resource "cloudflare_zero_trust_access_policy" "crawler" {
  account_id = var.account_id
  name       = "${local.wrangler.name} crawler"
  decision   = "non_identity"

  include = [
    { service_token = { token_id = cloudflare_zero_trust_access_service_token.crawler.id } },
  ]
}

resource "cloudflare_zero_trust_access_policy" "allowed_emails" {
  account_id = var.account_id
  name       = "${local.wrangler.name} allowed emails"
  decision   = "allow"

  include = [for email in var.allowed_emails : { email = { email = email } }]
  require = [
    { login_method = { id = cloudflare_zero_trust_access_identity_provider.google.id } },
  ]
}

resource "cloudflare_zero_trust_access_application" "dashboard" {
  account_id                = var.account_id
  name                      = local.wrangler.name
  type                      = "self_hosted"
  domain                    = local.worker_hostname
  destinations              = [{ type = "public", uri = local.worker_hostname }]
  allowed_idps              = [cloudflare_zero_trust_access_identity_provider.google.id]
  auto_redirect_to_identity = true

  policies = [
    { id = cloudflare_zero_trust_access_policy.crawler.id, precedence = 1 },
    { id = cloudflare_zero_trust_access_policy.allowed_emails.id, precedence = 2 },
  ]
}
