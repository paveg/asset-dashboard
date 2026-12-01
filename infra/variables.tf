variable "state_passphrase" {
  description = "Passphrase that encrypts state and plan files. At least 16 characters."
  type        = string
  sensitive   = true
}

variable "cloudflare_api_token" {
  description = "Cloudflare API token with the permissions listed in docs/how-to/set-up-cloudflare-access.md."
  type        = string
  sensitive   = true
}

variable "google_client_id" {
  description = "OAuth client ID of the Google Cloud web application."
  type        = string
}

variable "google_client_secret" {
  description = "OAuth client secret of the Google Cloud web application."
  type        = string
  sensitive   = true
}

variable "account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "workers_subdomain" {
  description = "The account's workers.dev subdomain, the <subdomain> in <worker>.<subdomain>.workers.dev."
  type        = string
}

variable "allowed_emails" {
  description = "Google accounts that may sign in to the dashboard."
  type        = list(string)

  validation {
    condition     = length(var.allowed_emails) > 0
    error_message = "allowed_emails must list at least one address."
  }
}
