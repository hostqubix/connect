# HostQubix Connect — Implementation Tracker

## Status Legend
- `[x]` Completed & verified
- `[~]` In progress
- `[ ]` Pending

## Phase 1: Foundation
- [~] Initialize Next.js App Router + TypeScript strict + Tailwind CSS v4 + shadcn/ui tokens + Vitest + Playwright
- [ ] Cross-platform application data directory manager & security permissions
- [ ] Complete normalized SQLite + Drizzle ORM schema & migrations (WAL, FKs, indexes)
- [ ] Centralized AES-256-GCM encryption service with external key storage & rotation
- [ ] Sensitive data recursive redaction service (`[REDACTED]`)
- [ ] First-time 6-step setup wizard (transactional, localhost-protected, single-run)
- [ ] Local auth (Argon2id, DB sessions, remember-me, CSRF, rate limiting, RBAC, recovery codes, optional TOTP)
- [ ] Shared dashboard layout shell (collapsible sidebar, breadcrumbs, command palette, theme switcher, notifications)

## Phase 2: Cloudflare Integration
- [ ] Centralized server-only Cloudflare API client (retries, pagination, rate-limit, timeouts, correlation IDs)
- [ ] Complete Cloudflare API logging (`api_request_logs` + `api_request_attempts` + interrupted recovery)
- [ ] Cloudflare OAuth 2.0 + PKCE (`S256`) flow with configurable client & dynamic scope support
- [ ] Scoped API token fallback with live validation & permission discovery
- [ ] Automatic resource discovery (accounts, zones, DNS, tunnels, configs, connectors, routes, vnets, Access)
- [ ] Cloudflare synchronization engine (intervals, jitter, reconciliation, stale/permission distinction)
- [ ] Accounts, Domains, DNS Records, Tunnels, Tunnel Creation Wizard, Public Hostnames, Connectors, Private Networks & Access GUIs

## Phase 3: Local Infrastructure
- [ ] Cross-platform OS adapters (macOS, Linux, Windows) with capability detection
- [ ] `cloudflared` detection, version check, installer/updater GUI (checksum verification, custom path)
- [ ] Managed connector lifecycle (protected token files, explicit arg arrays, crash recovery, reconciliation)
- [ ] Isolated PM2 supervision (`ecosystem.config.cjs`, dedicated `PM2_HOME`)
- [ ] Cross-platform launcher scripts (`setup`, `start`, `stop`, `restart`, `status`, `doctor`, `maintenance`)
- [ ] Standalone `hostqubix-worker` process & SQLite persistent background job queue (atomic leases)

## Phase 4: Developer Workspace
- [ ] Local project registration & automatic framework/package-manager/script detection
- [ ] Multi-service project configurations & dependency-aware start/stop with stdout/stderr logs
- [ ] Local port & listening service discovery (OS-specific, bounded, read-only)
- [ ] Quick Tunnels (`trycloudflare.com`) lifecycle, real URL parsing, QR code, expiration

## Phase 5: Monitoring & Notifications
- [ ] Health monitor schema, CRUD, & automatic monitor discovery (safe GET/HEAD defaults)
- [ ] Persistent scheduler & executors (HTTP/HTTPS, TCP, DNS, TLS certificate, process checks)
- [ ] Assertions, timing breakdown (null when unavailable), incidents lifecycle, uptime statistics
- [ ] Notifications engine (in-app, optional desktop, optional SMTP, optional webhook) with deduplication & cooldown

## Phase 6: Gateway & Traffic Inspection
- [ ] Standalone `hostqubix-gateway` streaming reverse proxy (HTTP/HTTPS, SSE, WebSockets, backpressure)
- [ ] Safe gateway route management with Cloudflare ingress preview, backup, verification & rollback
- [ ] Bounded asynchronous traffic logger & encrypted `traffic_payloads` store
- [ ] Traffic capture policies (default: metadata + sanitized headers; explicit opt-in for bodies)
- [ ] Traffic Inspector GUI, Live SSE Requests, Request Details tabs, Traffic Analytics (minute/hour/day)

## Phase 7: Developer Tools
- [ ] HTTP request replay (authorized local origins, explicit confirmation for mutating methods)
- [ ] Built-in API testing client, saved collections & encrypted environments
- [ ] Webhook testing endpoints, custom responses, forwarding rules, signature verification
- [ ] Endpoint protection (HTTP Basic auth, IP allowlist, signed temporary links, rate limiting)
- [ ] Network diagnostics suite & persisted results

## Phase 8: Application Utilities
- [ ] Storage statistics, global/category quotas, configurable retention policies & batch cleanup
- [ ] Consistent SQLite backups (WAL-safe), encrypted exports, verification & restore preview
- [ ] Lifecycle settings, instance lock, system info & updates check
- [ ] Optional Electron wrapper documentation / skeleton evaluation

## Phase 9: Verification & Documentation
- [ ] Unit, integration, security, E2E (Playwright), and controlled performance tests
- [ ] Security audit, secret leak scan, and typecheck/lint/build gates
- [ ] Complete `README.md`, `SECURITY.md`, `TESTING.md`, `CHANGELOG.md`
- [ ] Final delivery report distinguishing implemented, auto-tested, manually verified, and unverified items
