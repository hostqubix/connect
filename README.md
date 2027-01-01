# Connect

**Connect** is a local-first development utility that unifies local project management, listening port discovery, Cloudflare Tunnel & DNS management, Quick Tunnels, health monitoring, HTTP reverse proxy traffic inspection, API testing, webhook testing, network diagnostics, and storage/backup management in a single dashboard.

## Quick Start

Install dependencies and launch everything with a single command (directories, SQLite migrations, encryption keys, worker, gateway, and Next.js dashboard are initialized automatically):

### Using npm

```bash
npm install
npm run dev      # Development mode with hot reload
npm start        # Production mode (auto-builds if missing)
```

### Using pnpm

```bash
pnpm install
pnpm dev         # Development mode with hot reload
pnpm start       # Production mode (auto-builds if missing)
```

Open **http://127.0.0.1:3080** in your browser to complete the first-time setup wizard.

- `connect-web`: `http://127.0.0.1:3080`
- `connect-gateway`: `http://127.0.0.1:9080`
- `connect-worker`: background jobs, monitoring, sync, retention, reconciliation

## Factory Reset

Reset all local Connect data (accounts, database, credentials, encryption keys, logs, jobs, runtime state) and return to `/setup`:

```bash
npm run reset
# or
pnpm reset
```

Or via the GUI: **Settings → System → Reset Application** (requires administrator password, acknowledgement, and typing `RESET CONNECT`).

Factory reset **never** deletes your project source code, application source code, independently installed `cloudflared`, unrelated PM2 processes, or remote Cloudflare tunnels/DNS/zones.

## Encryption Key Backup & Recovery

- Download your recovery key or a password-protected encrypted backup right on the **Setup Complete** screen, or anytime from **Settings → Security → Encryption Keys**.
- Exporting or restoring requires administrator password confirmation and is recorded in the audit log. Plaintext keys are never exposed in ordinary API responses, logs, or browser storage.

## Cloudflare Connection

1. Open **Cloudflare → Accounts** in Connect.
2. Click **Connect with Cloudflare** to open the official Cloudflare API token creation page with the required permissions pre-selected (`account_settings:read`, `argotunnel:edit`, `access:edit`, `zero_trust:edit`, `zone:read`, `dns:edit`).
3. Generate and copy the API token in Cloudflare.
4. Paste it into **Connect with API Token** and click **Validate & Connect**.
5. Connect verifies the token, encrypts it with AES-256-GCM, probes permissions, and automatically discovers your accounts, zones, DNS records, tunnels, hostnames, and connectors.

Existing connections can be synchronized, tested, inspected for permissions, renamed, token-replaced (validated before overwriting), or disconnected safely via the row menu without affecting remote Cloudflare resources.

- Partial tunnel deployments preserve the created tunnel and offer a **Retry DNS Record** button so retrying never creates duplicate tunnels.

## Application Data Directory

Connect stores persistent data outside the repository (and automatically detects existing `HostQubix/Connect` / `hostqubix-connect` data directories without losing data or keys):

- **macOS:** `~/Library/Application Support/Connect`
- **Linux:** `${XDG_DATA_HOME:-$HOME/.local/share}/connect`
- **Windows:** `%LOCALAPPDATA%\Connect`

Override via `CONNECT_DATA_DIR`.

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm run doctor
```

See [ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md), [IMPLEMENTATION.md](IMPLEMENTATION.md), [TESTING.md](TESTING.md), and [CHANGELOG.md](CHANGELOG.md).
