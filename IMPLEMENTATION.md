# Connect — Implementation Tracker

## Status Legend
- `[x]` Completed & verified
- `[~]` In progress / optional enhancement
- `[ ]` Pending

## Phase 1: Foundation
- [x] Next.js 16 App Router + TypeScript strict + Tailwind CSS v4 + shadcn/ui Radix primitives + Vitest + Playwright
- [x] Connect branding, official logo (`ConnectLogo`, `public/connect-logo.png`, `src/app/icon.png`), blue/cyan brand theme, branded `not-found.tsx` and `error.tsx`
- [x] Cross-platform application data directory manager & security permissions (preserves legacy `HostQubix/Connect` paths)
- [x] Complete normalized SQLite + Drizzle ORM schema & migrations (WAL, FKs, indexes)
- [x] Centralized AES-256-GCM encryption service with external key storage, rotation, recovery export & restore
- [x] Sensitive data recursive redaction service (`[REDACTED]`)
- [x] First-time 6-step setup wizard (transactional, localhost-protected, single-run) + recovery key download
- [x] Local auth (Argon2id, DB sessions, remember-me, CSRF, rate limiting, RBAC, recovery codes, optional TOTP)
- [x] Shared dashboard layout shell (collapsible sidebar, breadcrumbs, theme switcher, global top progress bar)
- [x] Reusable `Button` loading props (`loading`, `loadingText`), global TanStack Query `keepPreviousData`, and layout-matched `Skeleton` states across all 19 dashboard pages

## Phase 2: Cloudflare Integration
- [x] Centralized server-only Cloudflare API client (retries, pagination, rate-limit, timeouts, correlation IDs)
- [x] Complete Cloudflare API logging (`api_request_logs` + `api_request_attempts` + interrupted recovery)
- [x] Simplified single-button **Connect with Cloudflare** API token flow (with live permission probing, token replacement, rename, sync, disconnect)
- [x] Automatic resource discovery (accounts, zones, DNS, tunnels, configs, connectors, routes, vnets, Access)
- [x] Cloudflare synchronization engine (intervals, jitter, reconciliation, stale/permission distinction)
- [x] Accounts, Domains & DNS, Tunnels (auto-start connector, inline Start/Stop/Restart/Logs, Error 1033 warning banner, safe partial-failure recovery & `deleteManagedDns` opt-in)

## Phase 3: Local Infrastructure
- [x] Cross-platform OS adapters (macOS, Linux, Windows) with capability detection
- [x] `cloudflared` detection, version check, installer/updater GUI (checksum verification, custom path)
- [x] Managed connector lifecycle (protected `0600` token files, persistent log file descriptors, sanitized keys, crash reconciliation with error extraction)
- [x] Isolated PM2 supervision (`ecosystem.config.cjs`, dedicated `PM2_HOME`)
- [x] Single-command automatic cross-platform launcher (`npm run dev` / `pnpm dev` / `npm start` / `pnpm start`) and CLI/GUI factory reset (`npm run reset` / `pnpm reset`)
- [x] Standalone `connect-worker` process & SQLite persistent background job queue (atomic leases)

## Phase 4: Developer Workspace
- [x] Local project registration & automatic framework/package-manager/script detection
- [x] Multi-service project configurations & start/stop management
- [x] Local port & listening service discovery (OS-specific, bounded, read-only)
- [x] Quick Tunnels (`trycloudflare.com`) lifecycle, real URL parsing, QR code

## Phase 5: Monitoring & Notifications
- [x] Health monitor schema, CRUD & checks (HTTP/HTTPS, TCP, DNS, TLS certificate)
- [x] Persistent scheduler, incidents lifecycle, uptime statistics
- [x] Notifications engine (in-app, optional SMTP, optional webhook)

## Phase 6: Gateway & Traffic Inspection
- [x] Standalone `connect-gateway` streaming reverse proxy (HTTP/HTTPS, SSE, WebSockets, backpressure, restart action)
- [x] Safe gateway route management & traffic capture policies (metadata + sanitized headers default; opt-in encrypted payloads)
- [x] Traffic Inspector GUI, live SSE streaming, request details & replay

## Phase 7: Developer Tools
- [x] Built-in API testing client, saved requests & SSRF guards
- [x] Webhook receiver endpoints, signature verification & local forwarding
- [x] Endpoint protection (HTTP Basic auth, IP allowlist, signed temporary links, rate limiting)
- [x] Network diagnostics suite & persisted results

## Phase 8: Application Utilities
- [x] Storage statistics, configurable retention policies & cleanup
- [x] Consistent SQLite backups (WAL-safe) & SHA-256 verification
- [x] Cross-platform GitHub Actions CI (`.github/workflows/ci.yml`: typecheck, lint, unit/integration/security, coverage, production build, Playwright E2E)

## Phase 9: Verification & Documentation
- [x] TypeScript strict check (0 errors) & ESLint (0 errors, 0 warnings)
- [x] Unit, integration & security tests passing (`vitest run`)
- [x] Live end-to-end Cloudflare Tunnel verification (`connect-e2e-myct0mxc.ghostcompiler.in` → HTTP 200 → clean teardown)
- [x] Production build verification (`next build` + `build-processes.mjs`)
- [~] Playwright E2E expansion (core spec exists in `tests/e2e/app.spec.ts`; executes in CI on push)
