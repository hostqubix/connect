# HostQubix Connect — Repository Audit

**Date:** 2027-01-01  
**Audited Version:** `1.4.0`  
**Repository:** `git@github.com:hostqubix/connect.git` (`https://github.com/hostqubix/connect`)  
**Current Branch:** `main` (commit `1525030`, clean working tree)  
**Environment:** macOS (Darwin ARM64), Node.js `v26.15.1`, npm `11.21.3`

## 1. Executive Findings

HostQubix Connect already has a solid, working three-process modular monolith (`connect-web`, `connect-worker`, `connect-gateway`) built on Next.js 16, React 19, Tailwind CSS v4, Radix/shadcn UI, Fastify, SQLite (`better-sqlite3`), Drizzle ORM, Zod, Recharts, TanStack Query/Table, Vitest, and Playwright.

However, the existing repository is missing the distribution, CLI, native service orchestration, Node.js update orchestration, GitHub/release automation (decimal rollover), and complete public Markdown + VitePress HTML + GitHub Pages documentation platform specified in the engineering assignment.

## 2. Classification of Gaps

### P0 — Critical for Distribution & Specification Compliance
- **Package metadata & global npm distribution (`package.json`):** Currently `"name": "connect"`, `"private": true`, no `"bin"` entry for `connect`, no `"files"` allowlist, no `"publishConfig"`.
- **Unified Node.js CLI (`src/cli/`):** No centralized typed command registry or `connect` binary entrypoint (`dist/cli/index.js`). Only standalone scripts in `scripts/` exist.
- **Runtime supervisor without mandatory manual PM2:** `scripts/launcher.mjs` falls back to child spawning when PM2 is unavailable, but there is no `connect runtime run` supervisor with PID creation-time identity verification, single-instance lock, crash-loop detection, and heartbeat tracking.
- **Cross-platform native service adapters:** `src/server/platforms/index.ts` only detects `serviceManager` (`launchd`, `systemd`, `windows_service`). Actual install/uninstall/start/stop/restart/enable/disable/repair/status implementations do not exist.
- **Public documentation platform & GitHub Pages:** No `docs/` directory, no VitePress configuration, no static HTML build, no `.github/workflows/docs.yml`, no screenshot automation pipeline.

### P1 — High Priority Functional Gaps
- **Node.js application updater (`src/server/updates/`):** No update check, channel selection (`stable`/`beta`/`alpha`/`rc`), update lock, detached updater script, or recovery state.
- **GitHub manager & automated release manager (`src/server/github/`, `src/server/release/`):** No decimal rollover versioning (`1.0.9 -> 1.1.0`, `1.9.9 -> 2.0.0`), no prerelease counter handling, no release state machine, no release dry-run/resume CLI.
- **Persistent queue CLI & state richness:** `src/server/jobs/queue.ts` supports `pending`/`running`/`completed`/`failed`/`cancelled` with atomic lease claiming, but lacks pause/resume control, `scheduled`/`retrying`/`dead_letter` helpers, retry/purge CLI commands, and queue summary stats API.
- **Documentation reference generation & validation (`src/server/documentation/`):** No automated CLI/config/API/release doc generators, no link/screenshot/secret validator, no offline docs manager.
- **CI/CD workflows:** Only `.github/workflows/ci.yml` exists. Missing `security.yml`, `release.yml`, `publish-npm.yml`, and `docs.yml`.
- **Dashboard UX:** Missing Help & Documentation page (`/help`), Service/Update/Queue management UI affordances, contextual docs links, local domains/certificates/docker views.

### P2 — Medium Priority Improvements
- **Local tools coverage:** Local domains mapping, local HTTPS certificate management helpers, Docker CLI inspection adapter, and expanded `connect` CLI subcommands for DNS, ports, API client, webhooks, monitoring, database, backup, diagnostics.
- **README.md:** Current `README.md` (82 lines) is developer-checkout oriented (`npm install && npm run dev`) rather than global npm install (`npm install -g @hostqubix/connect`) with full feature overview, architecture diagram, screenshot gallery, and links to the documentation website.
- **Data directory conventions:** `src/server/storage/paths.ts` supports `CONNECT_DATA_DIR`, `HOSTQUBIX_DATA_DIR`, and legacy `HostQubix/Connect` detection, and should also honor `CONNECT_HOME` and expose logical directories (`config/`, `database/`, `backups/`, `logs/`, `runtime/`, `cache/`, `binaries/`, `certificates/`, `exports/`, `secrets/`, `updates/`, `documentation/`).

### P3 — Nice-to-Have & Environment Notes
- **Local toolchain observations:**
  - `pnpm` ServBay alias fails to locate Node without project config; `npm` (`11.21.3`) and `node` (`v26.15.1`) work directly.
  - `gh` (GitHub CLI), `cloudflared`, and `docker` are not installed on this workstation; adapters must detect missing binaries gracefully and report actionable instructions without failing offline tests.
  - No Git tags exist yet (`git tag -l` is empty), while `package.json` and `CHANGELOG.md` are at `1.4.0`.
  - No legal `LICENSE` file currently exists in the repository; per engineering restrictions, we must NOT invent a new legal license without owner approval and must record this as a release blocker/open decision.

## 3. Existing Strengths to Preserve
- 91-table normalized SQLite schema (`src/server/database/schema/`) with Drizzle migrations (`drizzle/`).
- AES-256-GCM field-level encryption with AAD and external master key (`src/server/encryption/`).
- Argon2id auth, DB-backed opaque sessions, CSRF/Host/Origin validation, TOTP 2FA, recovery codes, RBAC (`src/server/auth/`).
- Hardened Fastify/HTTP reverse proxy gateway with WebSocket upgrades, fail-closed protection rules, webhook HMAC/Stripe/GitHub verification, redacted encrypted capture (`src/server/gateway/proxy.ts`).
- Centralized Cloudflare REST API client with endpoint-aware secret redaction, strict envelope validation, capability probing, and sync engine (`src/server/cloudflare/`, `src/server/synchronization/`).
- Managed `cloudflared` connector lifecycle with detached `0600` token files and orphan PID detection (`src/server/cloudflared/manager.ts`).
- Analytical Recharts overview dashboard, Tunnel detail page, Traffic Inspector Pro, and query-state skeletons.
- Existing Vitest unit/integration/security tests and Playwright E2E spec.
