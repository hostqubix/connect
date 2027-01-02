<p align="center">
  <img src="public/connect-logo.png" alt="HostQubix Connect" width="88" />
</p>

<h1 align="center">HostQubix Connect</h1>

<p align="center">
  <strong>The all-in-one local development control center.</strong>
</p>

<p align="center">
  Manage local projects, Cloudflare Tunnels, DNS, listening ports, local domains &amp; HTTPS, reverse proxy traffic inspection, API requests, webhooks, health monitoring, Docker, persistent background queues, native OS services, updates, releases, and documentation from one unified CLI and dashboard.
</p>

<p align="center">
  <a href="https://github.com/hostqubix/connect"><img src="https://img.shields.io/badge/source-hostqubix%2Fconnect-1d6ee0" alt="Repository" /></a>
  <a href="https://www.npmjs.com/package/@hostqubix/connect"><img src="https://img.shields.io/npm/v/@hostqubix/connect?color=18b0d4&amp;label=version" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D24.0.0-339933" alt="Node.js >=24" />
  <a href="https://www.npmjs.com/package/@hostqubix/connect"><img src="https://img.shields.io/badge/npm-%40hostqubix%2Fconnect-cb3837" alt="npm package" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" />
</p>

> **Package & Docs Status:** `@hostqubix/connect` is publicly published under the MIT license via npmjs.com (GitHub Actions OIDC Trusted Publishing with provenance). Full documentation is live at [https://hostqubix.github.io/connect/](https://hostqubix.github.io/connect/).

## Install HostQubix Connect

**Global installation (recommended)**

> **Note:** The npmjs.com sidebar install box defaults to `npm i @hostqubix/connect`. Always include `-g` to install the `connect` CLI globally so it works from any directory.

```bash
npm install -g @hostqubix/connect
```

**Verify installation**

```bash
connect --version
```

**Start Connect**

```bash
connect doctor
connect start
```

**Open the dashboard**

```text
http://127.0.0.1:3080
```

**Update**

```bash
npm update -g @hostqubix/connect
```

**Uninstall**

```bash
connect uninstall                # Stop & remove service (preserves user data)
npm uninstall -g @hostqubix/connect
```

## Quick Navigation

- [Documentation Website](https://hostqubix.github.io/connect/)
- [Installation Guide](docs/getting-started/installation.md)
- [Quick Start](docs/getting-started/quick-start.md)
- [Uninstall HostQubix Connect](docs/getting-started/uninstallation.md)
- [Complete CLI Reference](docs/cli/command-reference.md)
- [Platform Guides](docs/platforms/compatibility.md)
- [Screenshot Gallery](docs/screenshots.md)
- [Troubleshooting](docs/troubleshooting/index.md)
- [GitHub Issues](https://github.com/hostqubix/connect/issues)
- [Changelog](CHANGELOG.md)
- [Security Policy](SECURITY.md)

## What Connect Does

HostQubix Connect is a **local-first, single-user developer control center** that consolidates workflows commonly spread across Laravel Herd, ngrok, Cloudflare Tunnel, Postman/Bruno, Charles Proxy, webhook.site, PM2, and Uptime Kuma — with zero mandatory cloud sync, zero Redis, zero external database, and full local data ownership.

- **Local Project Manager:** Framework detection (Next.js, Vite, Laravel, Django, FastAPI, Go, Rust, Docker Compose, etc.), multi-service supervision, env vars, logs, and script approval.
- **Cloudflare Tunnels & DNS:** Scoped API token authentication, zone & DNS discovery, named tunnels, Quick Tunnels (`trycloudflare.com`), managed `cloudflared` connectors with `0600` token files, and one-click Traffic Inspection routing.
- **Reverse Proxy Gateway & Traffic Inspector:** Streaming HTTP/HTTPS & WebSocket forwarding (`127.0.0.1:9080`), fail-closed protection rules, SSE live feed, redacted encrypted payload capture, replay, cURL export.
- **API Client & Webhooks:** Built-in HTTP request builder, collections, environments, local webhook capture with HMAC-SHA256 / GitHub / Stripe signature verification and replay.
- **Local Email Testing (Connect Mail V2):** Multi-mailbox native Node.js SMTP capture server (`127.0.0.1:1025`, zero Mailpit/Go/Docker needed) with local `.test` domains, aliases, independent per-mailbox inboxes, sandboxed HTML preview, real-time SSE updates, chaos simulation, and `connect mail` CLI.
- **Interactive Terminal UI & Safe Clear:** Laravel-inspired Ink 7 terminal dashboard (`npm run dev` / `connect logs`) with live service logs, SMTP/mailbox stats, diagnostics, and interactive multi-select data cleanup (`connect clear` / `npm run clear` — preserves credentials, accounts, projects, domains, and mailboxes).
- **Networking & Diagnostics:** Listening port discovery, `.test` local domain mappings, local self-signed HTTPS certificates, DNS/HTTP/TCP/TLS diagnostics.
- **Monitoring & Persistent Queue:** SQLite-backed job queue (no Redis) with atomic leases, retry backoff, pause/resume, dead-letter handling, and HTTP/TCP/DNS/TLS health checks.
- **Native Background Services & Updates:** Cross-platform user & system services (macOS `launchd`, Linux `systemd`, Windows Task Scheduler / WinSW), automatic startup, and Node.js-orchestrated updates with pre-update backups.
- **Maintainer Release & Docs Platform:** Custom decimal rollover versioning (`1.0.9 → 1.1.0`, `1.9.9 → 2.0.0`), GitHub manager, automated release dry-run/plan, VitePress static HTML documentation, and GitHub Pages CI/CD.

## Supported Platforms & Requirements

| Platform | Architecture | User Service | System Service |
|---|---|---|---|
| **macOS** | Intel / Apple Silicon | LaunchAgent (`com.hostqubix.connect`) | LaunchDaemon |
| **Linux** | x64 / ARM64 | `systemd --user` | `systemd` system unit |
| **Windows** | x64 / ARM64 | Task Scheduler (`HostQubixConnect`) | Windows Service (WinSW) |

- **Node.js:** `>= 24.0.0` (LTS recommended)
- **External tools (optional):** `cloudflared` (tunnels), `docker` (containers), `openssl` (local certs), `gh` (GitHub maintainer ops)

## Installation

### Global npm installation (recommended)

```bash
npm install -g @hostqubix/connect
```

Requires **Node.js `>= 24.0.0`**. See the [Installation Guide](docs/getting-started/installation.md) for Windows PowerShell, macOS, Linux, and global `PATH` troubleshooting.

### From source checkout (contributors)

```bash
git clone https://github.com/hostqubix/connect.git
cd connect
npm install
npm run build
./connect --version          # Dev wrapper (macOS / Linux; auto-builds CLI if needed)
./connect doctor
# On Windows, or directly via Node.js:
node dist/cli/index.js --version
```

Use `./connect <command>` in dev mode to run any CLI command (`./connect start`, `./connect logs`, `./connect mail`, `./connect clear`, etc.) without installing globally. Run `npm run dev` to launch the live dashboard, gateway, worker, SMTP server, VitePress docs, and interactive terminal UI.

## Quick Start

```bash
connect doctor
connect start
```

Open **http://127.0.0.1:3080** in your browser.

- `connect-web`: `http://127.0.0.1:3080`
- `connect-gateway`: `http://127.0.0.1:9080`
- `connect-mail`: `127.0.0.1:1025` (local SMTP capture)
- `connect-worker`: background queue, monitoring, sync, retention, backups

## Everyday Commands

```bash
connect start                       # Start runtime supervisor
connect stop                        # Graceful shutdown
connect restart                     # Restart runtime
connect status                      # Runtime, service, DB, and queue status
connect doctor                      # Run health & environment diagnostics
connect logs                        # Interactive terminal UI & live logs
connect mail                        # Manage local SMTP server & mailboxes
connect clear                       # Interactive data cleanup (preserves credentials)
connect update --check              # Check for newer releases
connect queue status                # Persistent queue overview
connect ports list                  # Discover listening local ports
connect diagnostics export          # Export diagnostic JSON report
connect docs                        # Open documentation URL
```

## Native Services & Automatic Startup

```bash
# User-level background service (starts on user login)
connect service install --user --enable --start
connect service status

# System-boot service (requires administrator/root privileges)
connect service install --system --enable --start

# Autostart helpers
connect autostart status
connect autostart disable
```

## Architecture

```mermaid
flowchart TD
    OS["Native OS Service Manager (launchd / systemd / Task Scheduler)"]
    SUP["Connect Runtime Supervisor (connect runtime run)"]
    WEB["Web Dashboard & API (127.0.0.1:3080)"]
    WRK["Worker & Persistent Queue"]
    GW["Gateway Reverse Proxy (127.0.0.1:9080)"]
    MAIL["Connect Mail SMTP (127.0.0.1:1025)"]
    DB["SQLite (WAL) + Encrypted Credentials"]
    CF["Managed cloudflared Connectors"]

    OS --> SUP
    SUP --> WEB
    SUP --> WRK
    SUP --> GW
    SUP --> MAIL
    SUP --> CF
    WEB --> DB
    WRK --> DB
    GW --> DB
    MAIL --> DB
```

See [System Architecture](docs/architecture/system-architecture.md) for full details.

## Local Data & Privacy

All persistent data lives outside the npm package directory (override with `CONNECT_HOME` or `CONNECT_DATA_DIR`):

- **macOS:** `~/Library/Application Support/Connect` (auto-detects legacy `HostQubix/Connect`)
- **Linux:** `${XDG_DATA_HOME:-$HOME/.local/share}/connect`
- **Windows:** `%LOCALAPPDATA%\Connect`

No mandatory telemetry. Sensitive tokens and captured payloads are encrypted with **AES-256-GCM** using an external master key (`0600` key file or OS keychain) and recursively redacted before logging.

## Uninstallation

```bash
connect uninstall                # Stop & remove service (preserves user data)
connect uninstall --purge-data   # Also remove local Connect data (asks confirmation)
npm uninstall -g @hostqubix/connect
```

## Maintainer Workflow

```bash
connect github status
connect docs sync
connect docs validate
connect docs build
connect release check
connect release --dry-run
```

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run docs:validate
npm run docs:build
npm pack --dry-run
```

## License

Licensed under the [MIT License](LICENSE).
