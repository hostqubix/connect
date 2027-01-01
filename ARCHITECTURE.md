# Connect — Architecture Decision Record & System Architecture

## 1. Overview

Connect is a local-first development utility combining local project management, Cloudflare Tunnel & DNS management, HTTP reverse proxy traffic inspection, health monitoring, API testing, webhook testing, and process supervision in a unified Next.js App Router dashboard backed by three independently supervised processes and a local SQLite database.

## 2. Three-Process Modular Monolith

1. **`connect-web`** (Next.js App Router, Node.js runtime, default port `3080`, bound to `127.0.0.1`)
   - Management dashboard UI (Tailwind CSS v4, shadcn/ui / Radix primitives, Lucide, Recharts, TanStack Table & Query).
   - Authenticated REST management API (`/api/**`) with Zod validation, RBAC permissions, CSRF/Origin validation, and correlation IDs.
   - Server-Sent Events (`/api/events/stream`, `/api/traffic/stream`) for live updates.
   - Never runs long-lived dev servers or `cloudflared` connectors inside HTTP request handlers.

2. **`connect-worker`** (Standalone Node.js process, `processes/worker.ts`)
   - Claims and executes persistent jobs from the SQLite `background_jobs` table using atomic lease updates and crash recovery.
   - Runs scheduled health checks (HTTP, HTTPS, TCP, DNS, TLS, process checks), evaluates assertions, manages incidents, and computes statistics.
   - Runs Cloudflare synchronization engine (accounts, zones, tunnels, configs, DNS, virtual networks, private routes, access apps/policies).
   - Reconciles managed process state against OS PIDs, aggregates traffic metrics (minute/hour/day), sends deduplicated notifications, enforces retention policies, and performs consistent SQLite backups.

3. **`connect-gateway`** (Standalone Fastify / Node.js HTTP streaming reverse proxy, `processes/gateway.ts`, default port `9080`, bound to `127.0.0.1`)
   - Streaming, backpressure-aware reverse proxy for HTTP/HTTPS origins, SSE, and WebSocket upgrades.
   - Matches incoming requests strictly against validated `gateway_routes` (no open proxy behavior).
   - Enforces optional endpoint protection (HTTP Basic auth, IP allowlist, signed temporary access links, rate limiting) and webhook receiver routing.
   - Captures sanitized traffic metadata and policy-gated encrypted payloads via a bounded asynchronous queue (never blocking forwarding on synchronous DB writes). Tracks dropped-log counters explicitly.
   - Note: Stopping `connect-web` does not interrupt `connect-gateway`, `connect-worker`, or running `cloudflared` connectors. Stopping `connect-gateway` interrupts only traffic routed through the gateway listener.

## 3. Architecture Decisions (ADRs)

### ADR-001: SQLite Driver & Drizzle ORM
- **Decision:** Use `better-sqlite3` with Drizzle ORM (WAL mode, `foreign_keys = ON`, `busy_timeout = 5000`). Store the database inside the OS-specific application data directory, never inside the repository.
- **Fallback Awareness:** If a runtime lacks compatible native `better-sqlite3` bindings, Node.js `node:sqlite` (`DatabaseSync`) is available as an alternative runtime driver documented in platform compatibility checks.
- **Why:** Zero external DB dependencies, ACID transactions, native WAL concurrency, and clean migration support via Drizzle Kit.

### ADR-002: Field-Level Encryption & External Key Storage
- **Decision:** Encrypt all sensitive credentials and retained sensitive payloads using **AES-256-GCM** with random 96-bit IVs, authentication tags, versioned envelope format (`v1:<keyId>:<iv>:<tag>:<ciphertext>`), and Associated Authenticated Data (AAD) binding each ciphertext to its table/field/record purpose.
- **Key Storage:** Master key stored outside SQLite via OS-native key stores where available (macOS Keychain via `security`, Windows DPAPI/Credential Manager, Linux `secret-tool`) with a restrictive-permission (`0600`) key file fallback in the app data `credentials/` directory for headless environments. Never stored inside SQLite or committed to Git.
- **Password Hashing:** Argon2id via `@node-rs/argon2` (NAPI-RS, ABI-stable).

### ADR-003: Cloudflare Integration & Centralized API Client
- **Decision:** All outbound Cloudflare API calls route exclusively through `src/server/cloudflare/client.ts`.
- **OAuth Verification:** Official Cloudflare OAuth endpoints verified against docs:
  - Authorization: `https://dash.cloudflare.com/oauth2/auth`
  - Token: `https://dash.cloudflare.com/oauth2/token`
  - OpenID Config: `https://dash.cloudflare.com/.well-known/openid-configuration`
  - JWKS: `https://dash.cloudflare.com/.well-known/jwks.json`
  - Scopes dynamically fetched from `GET /client/v4/oauth/scopes` (mapped to Cloudflare API token permissions; dot/colon experimental scopes avoided).
  - Supports Authorization Code + PKCE (`S256`) for public clients with loopback redirect URIs, and confidential clients with encrypted client secrets.
  - Because OAuth availability depends on user-registered OAuth clients and granted scopes, a scoped **API Token** fallback is supported with live permission detection and least-privilege guidance.
- **Observability:** Every outbound Cloudflare API request writes a logical `api_request_logs` row and per-retry `api_request_attempts` rows with centralized recursive redaction.

### ADR-004: Cross-Platform Data Directory & Process Supervision
- **Data dirs:**
  - Windows: `%LOCALAPPDATA%\Connect` (legacy fallback: `%LOCALAPPDATA%\HostQubix\Connect`)
  - macOS: `~/Library/Application Support/Connect` (legacy fallback: `~/Library/Application Support/HostQubix/Connect`)
  - Linux: `${XDG_DATA_HOME:-$HOME/.local/share}/connect` (legacy fallback: `hostqubix-connect`)
  - Overridable via `CONNECT_DATA_DIR` (or legacy `HOSTQUBIX_DATA_DIR`).
- **PM2 Isolation:** Uses a project-managed PM2 dependency with an isolated `PM2_HOME` (`<dataDir>/runtime/pm2`) so Connect never touches unrelated user PM2 processes. Native OS service adapters handle startup integration (`launchd` on macOS, `systemd` on Linux with non-systemd fallback, Windows service/Task Scheduler guidance on Windows).

### ADR-005: Security Boundaries
- Localhost-first binding (`127.0.0.1`) for `web` and `gateway` listeners.
- `Host` and `Origin` header validation + CSRF token check on mutating management API routes.
- Strict CSP (`default-src 'self'`), escaped text rendering of all captured traffic payloads (never `dangerouslySetInnerHTML` on untrusted traffic).
- Explicit SSRF guards blocking cloud metadata endpoints (`169.254.169.254`, etc.) and requiring explicit opt-in for non-local targets.
- Strict argument arrays (`child_process.spawn` with `shell: false`) everywhere; never concatenate untrusted input into shell commands.
- Connector tokens written to protected (`0600`) files or passed via env/token-file rather than CLI arguments where supported.

## 4. Platform Compatibility Matrix

| Feature | macOS (Intel / ARM64) | Linux (x64 / ARM64) | Windows (x64 / ARM64) |
|---|---|---|---|
| Web / Worker / Gateway | Supported | Supported | Supported (adapter implemented, CI pending) |
| SQLite (`better-sqlite3`) | Verified locally | CI configured | CI configured |
| Key Storage | macOS Keychain + `0600` file fallback | libsecret (`secret-tool`) + `0600` file fallback | DPAPI / Credential Manager + file fallback |
| `cloudflared` Detection | Homebrew / PATH / custom | PATH / `/usr/bin` / custom | PATH / Winget / Program Files / custom |
| Native Service Manager | `launchd` (LaunchAgent) | `systemd` (user/system) + non-systemd fallback | Windows Service / Scheduled Task guidance |
| Local Port Discovery | `lsof` | `ss` / `netstat` / `/proc/net` | `netstat -ano` + `tasklist` |
| PM2 Supervision | Isolated `PM2_HOME` | Isolated `PM2_HOME` | Isolated `PM2_HOME` (no native `pm2 startup`) |
