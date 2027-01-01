# Webhook Manager

Receive local webhooks at `/__hqx_webhook/<slug>`, enforce HMAC-SHA256 / GitHub / Stripe (±300s) signature verification before forwarding, and cap payloads at 256 KiB.

## Related Documentation

- [CLI Command Reference](../cli/command-reference.md)
- [Troubleshooting](../troubleshooting/index.md)
- [Security Model](../security/security-model.md)
