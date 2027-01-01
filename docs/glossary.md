# Glossary

- **Autostart:** Automatic launch of HostQubix Connect on user login (`--user`) or pre-login system boot (`--system`).
- **cloudflared:** Cloudflare's official tunnel connector binary managed by Connect with protected `0600` token files.
- **Decimal Rollover Versioning:** Connect's custom SemVer-compatible strategy capping automatic `MINOR` and `PATCH` at `9`.
- **Gateway (`connect-gateway`):** Local reverse proxy listener (default `127.0.0.1:9080`) handling HTTP/HTTPS, WebSockets, webhooks, and traffic inspection.
- **Quick Tunnel:** Ephemeral `trycloudflare.com` tunnel requiring no Cloudflare account.
- **Runtime Supervisor:** Internal `connect runtime run` process supervising Web, Worker, and Gateway with locking, heartbeats, and crash-loop backoff.
- **WAL Mode:** SQLite Write-Ahead Logging mode providing concurrent reads, crash durability, and consistent live backups.
- **Worker (`connect-worker`):** Background Node.js process executing persistent queue jobs, health checks, sync, aggregation, and retention cleanup.
