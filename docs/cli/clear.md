# Clear Logs & Received Data (`connect clear` / `npm run clear`)

Clear runtime logs and captured/received development data **without touching credentials, encryption keys, user accounts, Cloudflare configurations, projects, domains, or mailboxes**.

## Usage

```bash
# Interactive multi-select checklist (TTY)
connect clear
npm run clear

# Preview without deleting anything
connect clear --dry-run

# Non-interactive / selective cleanup
connect clear --only logs,mail,traffic --yes
connect clear --all --yes
connect clear --only mail --json
```

## Interactive Controls

| Key | Action |
|---|---|
| `↑` / `↓` | Move cursor |
| `Space` | Toggle category checkbox |
| `a` | Select / deselect all categories |
| `Enter` | Clear selected categories |
| `q` / `Esc` / `Ctrl+C` | Cancel without deleting anything |

## Clearable Categories

| ID | Label | What Is Cleared |
|---|---|---|
| `logs` | Log files | Truncates `logs/*.log` in place (safe while running) |
| `app_logs` | App & system DB logs | `application_logs`, `process_logs`, `connector_logs`, `installation_logs`, sync runs |
| `audit_logs` | Auth & security DB logs | `authentication_logs`, `security_logs`, `audit_logs` *(off by default)* |
| `cloudflare_logs` | Cloudflare API logs | `api_request_logs`, `api_request_attempts` |
| `traffic` | HTTP traffic & payloads | `traffic_requests`, `traffic_payloads`, traffic aggregates, `payloads/` |
| `mail` | Captured emails & attachments | Emails, deliveries, attachments, raw `.eml`, mail events, SMTP sessions |
| `webhooks` | Received webhook events | `webhook_events` |
| `monitoring` | Health check history | Check results, attempts, status events, incidents |
| `jobs` | Completed/failed jobs | Finished `background_jobs`, `job_logs`, `job_attempts` *(keeps pending/running)* |
| `cache` | Cache & temp files | Contents of `cache/`, `spool/`, and `downloads/` |

## What Is ALWAYS Preserved

- Master encryption key (`credentials/master.key`) and encrypted secrets
- Local user accounts, passwords, 2FA settings, and active sessions
- Cloudflare accounts, API tokens, zones, tunnels, and DNS records
- Registered local projects, services, and environment variables
- Email domains, mailboxes, aliases, and SMTP listener settings
- Webhook endpoint definitions, health monitors, and API collections
