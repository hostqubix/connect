# Changelog

## 1.2.1 — Tunnel Error 1033 Fix, Connector Lifecycle & Flicker-Free Skeletons

- **Root cause fixed (Error 1033):** `POST /api/cloudflare/tunnels` registered `cloudflared_services` as `stopped` without starting the local connector, and `/cloudflare/tunnels` had no Start/Stop/Restart connector controls. `POST /api/cloudflare/tunnels` now auto-starts the managed `cloudflared` connector (`autoStartConnector: true` by default) and returns `connectorStarted` / `connectorPid` / `connectorError` cleanly.
- **Resilient detached connector supervision:** `startManagedConnector` now redirects stdout/stderr directly to a persistent `0600` log file descriptor (`logs/connector-<key>.log`) so detached `cloudflared` connectors survive `connect-web` restarts/HMR without `SIGPIPE`. Added `sanitizeConnectorKey`, `getConnectorLogTail`, `removeManagedConnectorTokenFile`, graceful exit waiting on `stopManagedConnector`, and crash error extraction during `reconcileConnectorStates()`.
- **Tunnel deletion cleanup:** `DELETE /api/cloudflare/tunnels` stops local managed connectors and deletes protected token files before removing the remote tunnel, with optional `deleteManagedDns` strictly scoped to Connect-owned CNAME records (`managedByHostqubix === true`).
- **Tunnels UI (`/cloudflare/tunnels`):** Added inline Start Connector / Restart / Stop buttons, Error 1033 warning banner when a tunnel has hostnames with a non-running connector, connector log viewer `Dialog`, auto-start checkbox on create, `AlertDialog` deletion confirmation, and live 8s polling.
- **Flicker-free loading & Skeleton coverage:** Enabled global TanStack Query `placeholderData: keepPreviousData` in `src/components/providers.tsx` so polling/refetches keep existing data visible without flickering. Added optional `loading` prop on `StatCard` and layout-matched shadcn/ui `<Skeleton />` loading states across all 19 dashboard pages.
- **Live E2E verification:** Verified end-to-end against `ghostcompiler.in` using a temporary tunnel (`connect-e2e-myct0mxc`), real local HTTP origin, managed `cloudflared` binary (`2026.12.2`), edge registration (~1.5s, status `healthy`, 2 connections), live HTTPS request returning HTTP 200 with unique JSON marker, graceful stop, and full cleanup.
- **Regression tests:** Added `tests/unit/tunnel-connector-lifecycle.test.ts` (5 tests covering path sanitization with spaces, token file cleanup, dead PID crash reconciliation with log-tail error extraction, clean stop reconciliation, and missing-token failure handling).

## 1.2.0 — Simplified Cloudflare Authentication & Connect Brand Theme

- **Simplified Cloudflare Accounts page (`/cloudflare/accounts`):** Removed competing OAuth client config forms, CLI certificate login/unlink cards, and multiple token buttons. API token authentication is now the single clean workflow with one primary **Connect with Cloudflare** button opening Cloudflare's official pre-filled API token page.
- **Connection management:** Added `PATCH /api/cloudflare/connections` for `rename`, `test`, and `replace_token` (validates new token before overwriting existing encrypted credential), enriched account/domain/tunnel counts, single header **Sync All** button when multiple accounts exist, **DropdownMenu** actions, **View Permissions** dialog, and **Disconnect** `AlertDialog` explaining local removal only.
- **Removed obsolete routes/helpers:** Deleted unused `/api/cloudflare/browser-login`, `src/server/cloudflared/browser-login.ts`, `/api/cloudflare/oauth/*`, and `src/server/cloudflare/oauth.ts` while preserving existing database records, `cloudflared` connector token management, and working REST API client.
- **Connect brand theme & shadcn primitives:** Derived light/dark primary & focus-ring tokens directly from the official logo (`#1d6ee0` / `#2584f0` blue, `#18b0d4` cyan, `#0d1320` sidebar), added Radix `Select`, `Dialog`, `AlertDialog`, and `DropdownMenu`, and replaced native `<select>` elements across the app.

## 1.1.0 — Corrections & Improvements

- **Branding & Logo:** Renamed application to **Connect**, integrated the official logo (`public/connect-logo.png`, `src/app/icon.png`, `ConnectLogo` component), updated manifest/favicon/titles/process names (`connect-web`, `connect-worker`, `connect-gateway`), and preserved legacy `HostQubix/Connect` data directories seamlessly without data or key loss.
- **Encryption Key Download & Restore:** Added versioned recovery key export, passphrase-protected encrypted backup export, SHA-256 integrity checks, recovery key import/restore (verified against existing encrypted DB secrets before overwriting), backup status tracking, and administrator password confirmation on both **Setup Complete** and **Settings → Security → Encryption Keys**.
- **Loading States & Global Progress Bar:** Extended `src/components/ui/button.tsx` with `loading` and `loadingText` props (spinner, `aria-busy`, disabled double-submit guard) and applied across interactive forms/actions; added `Skeleton` primitive and global theme-aware `GlobalProgressBarProvider` for Next.js App Router navigation (never fires on polling/SSE).
- **Cloudflare Browser Login & Tunnel Auth Root-Cause Fix:**
  - Identified root cause from live SQLite `api_request_logs`: `tunnels.create` and `tunnels.update_config` succeeded (`200 OK`), while `dns_records.list`/`dns_records.create` failed with `HTTP 403 / CF_10000 Authentication error` across all 5 zones because the token lacked **`Zone → DNS → Edit`**.
  - Added `formatActionableCloudflareError`, live token capability probing (`src/server/cloudflare/capabilities.ts`), account-scoped zone filtering, partial-failure tunnel creation responses with **Retry DNS Record** safe resume (preventing orphaned duplicate tunnels), and primary **Connect with Cloudflare** button integrating OAuth 2.0 + PKCE and internal `cloudflared tunnel login` browser flow (explicitly distinguishing `cert.pem` from REST API tokens).
- **CLI & GUI Factory Reset:** Added centralized `src/server/system/reset.ts`, `npm run reset` / `pnpm reset`, and **Settings → System → Reset Application** (requires admin password, acknowledgement, and `RESET CONNECT`; never deletes user source code, system `cloudflared`, unrelated PM2 processes, or remote Cloudflare resources).
- **Single-Command Automatic Startup:** Added cross-platform `scripts/launcher.mjs` wired to `npm run dev` / `pnpm dev` / `npm start` / `pnpm start` to automatically initialize directories, run SQLite migrations, prevent duplicate worker/gateway processes, auto-build when missing, and launch all three Connect processes.

## 1.0.0 — Initial Complete Implementation

- Modular three-process architecture: `hostqubix-web` (Next.js App Router), `hostqubix-worker`, and `hostqubix-gateway`.
- Normalized 91-table SQLite schema via Drizzle ORM + `better-sqlite3` (WAL mode, foreign keys, indexes, generated migrations in `drizzle/`).
- AES-256-GCM versioned field-level encryption with external master key storage and key rotation/backup support.
- Argon2id authentication, DB-backed sessions, CSRF protection, rate limiting, account lockout, single-use recovery codes, optional RFC 6238 TOTP, and RBAC permissions.
- 6-step transactional first-time setup wizard (`/setup`).
- Centralized Cloudflare API client with OAuth 2.0 + PKCE (`S256`), scoped API token fallback, automatic resource discovery, synchronization engine, and complete redacted API request/attempt logging.
- Cross-platform OS adapters (macOS, Linux, Windows), `cloudflared` detection/installation/connector lifecycle, Quick Tunnels (`trycloudflare.com`), isolated `PM2_HOME` supervision, and persistent background job queue.
- Local project registration & framework auto-detection (Laravel, Next.js, React, Vue, Nuxt, Vite, Angular, SvelteKit, Express, Fastify, NestJS, Django, Flask, FastAPI, PHP, Go, Rust, Static), multi-service process launcher, and local listening port discovery.
- Health monitoring engine (HTTP/HTTPS, TCP, DNS, TLS, process checks), incident lifecycle, uptime/percentile stats, and deduplicated notifications.
- Streaming HTTP/HTTPS reverse proxy gateway with WebSocket upgrades, strict route matching, endpoint protection, webhook receiver/forwarder, capture policies, recursive redaction, encrypted payloads, live SSE stream, and request replay.
- Built-in API testing client, webhook testing UI, network diagnostics suite, storage overview, retention cleanup, and WAL-consistent SQLite backups with SHA-256 verification.
