# Changelog

## 1.4.7 (2027-01-02)

### Added
- feat(dev): add ./connect local wrapper and document dev-mode usage (5ea8dcf)

## 1.4.6 (2027-01-02)

### Fixed
- fix: improve global npm install UX, group help, Node 24 guard, and tarball tests (a50d548)

## 1.4.5 (2027-01-02)

### Added
- feat: native multi-mailbox Connect Mail V2, Ink 7 interactive TUI, and safe connect clear (af87021)

## 1.4.4 (2027-01-01)

### Documentation
- docs: add captured Playwright onboarding screenshots (dark & light) (fd713d3)

## 1.4.3 (2027-01-01)

### Fixed
- fix: webpack prod build, installed-root migrations, CLI design system, readiness checks, and safe uninstall (0574377)

## 1.4.2 (2027-01-01)

### Fixed
- fix: resolve updater version consistency and release verification (81e8255)

## 1.4.0 — Fail-Closed Protections, 2FA UI/API, Traffic Inspection Routing & Analytical Dashboard

- **Fail-closed gateway protections ([proxy.ts](https://github.com/hostqubix/connect/blob/main/src/server/gateway/proxy.ts)):** Enabled protection rules that are incomplete, malformed, empty, or unknown (`basic_auth` missing credentials, empty/invalid `ip_allowlist`, invalid `rate_limit`, unsupported `protectionType`) now fail closed (`403`/`500`) instead of falling through.
- **Strict Cloudflare response validation ([client.ts](https://github.com/hostqubix/connect/blob/main/src/server/cloudflare/client.ts)):** Rejects malformed/truncated HTTP `200` responses (`MALFORMED_RESPONSE`) and non-array list results (`INVALID_LIST_RESPONSE`) instead of treating them as empty success collections.
- **Complete Two-Factor Authentication workflow ([2fa/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/auth/2fa/route.ts), [settings/page.tsx](https://github.com/hostqubix/connect/blob/main/src/app/(dashboard)/settings/page.tsx)):** Added full TOTP enrollment with QR code + manual secret, 6-digit verification, single-use recovery code generation/regeneration, and password-protected disable UI.
- **Enable Traffic Inspection per tunnel hostname ([tunnels/[id]/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/cloudflare/tunnels/[id]/route.ts), [tunnels/[id]/page.tsx](https://github.com/hostqubix/connect/blob/main/src/app/(dashboard)/cloudflare/tunnels/[id]/page.tsx)):** Added explicit one-click toggle routing `Internet → Cloudflare → cloudflared → Connect Gateway → Local Application` with loop prevention, automatic `gateway_routes` management, version snapshots, and clean restoration of the original origin when disabled. Never silently reroutes existing tunnels.
- **Dedicated Tunnel Detail page (`/cloudflare/tunnels/[id]`):** Live deployment stage checklist (7 stages), per-tunnel Recharts request volume chart, P50/P95/P99 latency metrics, connector controls & logs, Traffic Inspection toggles, and config history.
- **Redesigned Analytical Overview Dashboard ([overview/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/dashboard/overview/route.ts), [page.tsx](https://github.com/hostqubix/connect/blob/main/src/app/(dashboard)/page.tsx)):** Real SQLite aggregations powering Recharts Traffic Overview area chart, HTTP Response Status donut chart, Cloudflare API Activity stacked bar chart, Traffic by Tunnel bar chart, Storage Breakdown progress bars, active incidents banner, `1h`/`24h`/`7d`/`30d` time-range selector, auto-refresh toggle, and truthful empty states.
- **Upgraded Traffic Inspector Pro ([traffic/page.tsx](https://github.com/hostqubix/connect/blob/main/src/app/(dashboard)/traffic/page.tsx)):** Method & status filters, Pause/Resume/Clear live SSE controls with deduplication, JSON export, Copy cURL, tabbed detail viewer (`Overview` / `Headers` / `Payload`) with formatted JSON, stale-detail clearing on row switch, and state-changing replay confirmation `AlertDialog`.
- **Reusable query-state components ([query-state.tsx](https://github.com/hostqubix/connect/blob/main/src/components/shared/query-state.tsx)):** Added `QueryErrorBanner` with retry, `ChartSkeleton`, `TableSkeleton`, and `DetailPanelSkeleton` so errors never masquerade as empty datasets.
- **Security regression tests:** Added [v140-improvements.test.ts](https://github.com/hostqubix/connect/blob/main/tests/security/v140-improvements.test.ts) covering all fail-closed gateway protection rules and strict Cloudflare envelope/list validation.

## 1.3.0 — Security, Stability & Reliability Hardening

- **Reverse proxy & SSRF hardening ([proxy.ts](https://github.com/hostqubix/connect/blob/main/src/server/gateway/proxy.ts), [validation.ts](https://github.com/hostqubix/connect/blob/main/src/server/security/validation.ts)):**
  - Rejected absolute-form, protocol-relative, backslash, CRLF, and NUL request targets via `validateOriginRequestTarget()` so incoming URLs can never override configured upstream origins.
  - Enforced strict configured origin protocol/host/port and blocked cloud metadata IPs.
  - Implemented RFC 7230 `Connection`-header token hop-by-hop stripping, trusted-proxy client IP handling (only trusting `CF-Connecting-IP` from loopback), connection cap (`512`), bounded `rateBuckets` (max 10k entries), and byte+count bounded `logQueue` (2000 entries / 16 MiB).
- **Endpoint-aware secret redaction & historical log scrub ([redaction.ts](https://github.com/hostqubix/connect/blob/main/src/server/security/redaction.ts), [client.ts](https://github.com/hostqubix/connect/blob/main/src/server/cloudflare/client.ts)):**
  - Fixed plaintext Cloudflare tunnel connector token leakage in `api_request_logs` via `redactCloudflarePayload()` (redacts raw string `result` values on `/cfd_tunnel/:id/token` and token/secret fields on create/OAuth operations).
  - Added `scrubLeakedApiRequestLogs()` invoked automatically on worker startup.
  - Logged credential-resolution failures safely, added bounded streaming response reading (`10 MiB` cap), parsed both numeric and HTTP-date `Retry-After` headers, and made `recoverInterruptedApiLogs()` stale-aware (`120s`) so restarting workers never interrupt active `connect-web` requests.
- **Webhook signature & replay enforcement ([proxy.ts](https://github.com/hostqubix/connect/blob/main/src/server/gateway/proxy.ts), [devtools/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/devtools/route.ts)):**
  - Enforced HMAC/GitHub/Stripe signature verification **before** any forwarding or downstream side effects (HTTP `401` on missing/invalid/expired signatures), added ±300s Stripe timestamp replay protection, enforced `413` body cap (`256 KiB`), validated forwarding destinations with `validateOutboundUrl()`, and required a signing secret when verification is enabled.
- **WebSocket security & TLS parity ([proxy.ts](https://github.com/hostqubix/connect/blob/main/src/server/gateway/proxy.ts)):**
  - Applied full target validation, `checkEndpointProtection()` (Basic auth, IP allowlist, rate limits, signed links), TLS (`tls.connect` with `verifyOriginTls`) for `https:`/`wss:` upstreams, CRLF header stripping, idle timeouts, and graceful socket cleanup on shutdown.
- **Auth, RBAC, CSRF, CSP & SSE hardening ([service.ts](https://github.com/hostqubix/connect/blob/main/src/server/auth/service.ts), [http.ts](https://github.com/hostqubix/connect/blob/main/src/server/auth/http.ts), [logout/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/auth/logout/route.ts), [next.config.ts](https://github.com/hostqubix/connect/blob/main/next.config.ts), [traffic/stream/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/traffic/stream/route.ts)):**
  - Made recovery-code consumption and TOTP replay-counter updates **atomic** single SQL statements.
  - Bounded in-memory login rate-limit map (max 5000 entries + expiry pruning).
  - Fixed IPv6 bracket parsing in `isAllowedLocalHostHeader()` and `extraHosts` support in `isSafeRedirectOrigin()`.
  - Enforced CSRF & Host/Origin validation on `/api/auth/logout`; removed `'unsafe-eval'` from production CSP.
  - Enforced `projects.execute` RBAC on `/api/devtools` mutations and `/api/traffic` replay, `settings.manage` on `/api/observability` mutations, redacted sensitive saved API request headers/bodies, and escaped SQL `LIKE` wildcards.
  - Fixed SSE cursor pagination (`(createdAt, id)` ascending) to prevent skipped events and revalidated session/permissions on every SSE tick.
- **Sync, tunnel lifecycle, worker, monitoring & backup reliability ([synchronization/engine.ts](https://github.com/hostqubix/connect/blob/main/src/server/synchronization/engine.ts), [tunnels/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/cloudflare/tunnels/route.ts), [connections/route.ts](https://github.com/hostqubix/connect/blob/main/src/app/api/cloudflare/connections/route.ts), [jobs/queue.ts](https://github.com/hostqubix/connect/blob/main/src/server/jobs/queue.ts), [worker.ts](https://github.com/hostqubix/connect/blob/main/processes/worker.ts), [monitoring/engine.ts](https://github.com/hostqubix/connect/blob/main/src/server/monitoring/engine.ts), [maintenance.ts](https://github.com/hostqubix/connect/blob/main/src/server/storage/maintenance.ts)):**
  - Added DB-backed synchronization leases (`sync_lease:<scope>`), non-destructive `tunnelHostnames` upserts preserving IDs/relationships, connector stop + token cleanup on connection disconnect, and skip-DNS-on-ingress-failure guard.
  - Enforced worker lease ownership (`locked_by`) on job completion/failure/renewal, added retry backoff jitter, per-job execution timeouts, and marked unknown job types as `failed`.
  - Prevented concurrent duplicate health checks per monitor.
  - Added unique backup filenames (collision-safe), immediate `PRAGMA integrity_check` verification, and batched (`LIMIT 500`) retention cleanup.
- **Security regression tests:** Added [v130-hardening.test.ts](https://github.com/hostqubix/connect/blob/main/tests/security/v130-hardening.test.ts) (7 tests). All 8 test files (44 tests) pass with 0 TS errors and 0 ESLint errors/warnings.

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
