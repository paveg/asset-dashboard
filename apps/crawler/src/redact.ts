// Replaces each secret in text, so an error that quotes one prints a
// placeholder instead.
export function redact(text: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret) => secret.length >= 4)
    .toSorted((a, b) => b.length - a.length)
    .reduce((redacted, secret) => redacted.replaceAll(secret, "[redacted]"), text);
}
