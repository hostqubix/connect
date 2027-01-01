# HostQubix Connect — Implementation Plan

## Phase Execution Order

1. **Phase 1 — Audit:** Inspect repository, write `docs/internal/` audit reports, install dependencies, establish baseline test/build status.
2. **Phase 2 — Stabilization & Packaging:** Fix any baseline issues, configure `@hostqubix/connect` package metadata (`bin.connect`, `files`, `publishConfig`, `repository`, `homepage`), add Zod-validated `connect.release.json`.
3. **Phase 3 — Core Node.js Subsystems:**
   - `src/server/storage/paths.ts` — add `CONNECT_HOME` support & new logical directories (`config`, `cache`, `certificates`, `exports`, `secrets`, `documentation`).
   - `src/server/runtime/supervisor.ts` — unified runtime supervisor with single-instance lock, PID + start-time identity check, heartbeat, crash-loop detection, bounded backoff.
   - `src/server/services/index.ts` — cross-platform native service adapters (macOS `launchd`, Linux `systemd`, Windows Task Scheduler / Service wrapper) + `resources/services/` templates.
   - `src/server/updates/manager.ts` — Node.js updater with channels, policies, update lock, backup, detached updater script, recovery/resume.
   - `src/server/jobs/queue.ts` — queue pause/resume, stats, retry/purge, dead-letter transitions.
   - `src/server/storage/maintenance.ts` — verified backup restore with pre-restore recovery backup & DB optimization.
   - `src/server/network/` — local domains registry & local HTTPS certificate manager (with explicit approval guards).
   - `src/server/docker/manager.ts` — optional Docker CLI adapter.
   - `src/server/github/manager.ts` — GitHub repository discovery, auth, fast-forward sync, branches/tags/releases/doctor.
   - `src/server/release/versioning.ts` — custom decimal rollover versioning (`0..9`), prereleases, reconciliation.
   - `src/server/release/manager.ts` — release state machine, changelog generation, dry-run, resume, doctor.
   - `src/server/documentation/` — Zod config, generator (CLI/config/API/release refs), validator (links/images/secrets/mermaid/HTML), manager (`status`/`init`/`generate`/`validate`/`build`/`serve`/`preview`/`clean`/`sync`/`export`/`doctor`/`deploy`/`deployment`/`offline`/`screenshots`).
4. **Phase 4 — Centralized CLI Registry & Unified `connect` CLI (`src/cli/`):**
   - `src/cli/registry.ts` (single source of truth)
   - `src/cli/output.ts` (formatting, JSON, prompts, exit codes)
   - `src/cli/commands/*.ts` (all command groups implemented with real logic)
   - `src/cli/index.ts` (compiled to `dist/cli/index.js` via `scripts/build-processes.mjs`)
5. **Phase 5 — Dashboard Enhancements:**
   - `/help` (Help & Documentation page)
   - Contextual docs links across dashboard shell
   - Queue/Service/Update status APIs & UI enhancements
6. **Phase 6 — README & Complete Markdown Documentation (`docs/`):**
   - Root `README.md`
   - Complete `docs/` tree (`getting-started`, `cli`, `guides`, `tutorials`, `platforms`, `services`, `configuration`, `architecture`, `security`, `api`, `troubleshooting`, `development`, `releases`, `faq.md`, `glossary.md`, `screenshots.md`, `index.md`)
   - Auto-generated CLI, config, API/OpenAPI, and release metadata
7. **Phase 7 — VitePress Static HTML Website & Real Screenshots:**
   - `docs/.vitepress/config.ts`, custom Vue theme & components, local search, sitemap, Mermaid
   - `scripts/capture-screenshots.mjs` using Playwright against isolated temp runtime (dark + light)
   - Build static HTML (`docs/.vitepress/dist/`) and verify zero broken links
8. **Phase 8 — CI/CD Workflows, Tests & Final Verification:**
   - `.github/workflows/{ci,security,release,publish-npm,docs}.yml`
   - Unit, integration, and Playwright docs E2E tests
   - Full verification: `typecheck`, `lint`, `test`, `build`, `docs validate`, `docs build`, `npm pack --dry-run`, isolated CLI smoke test, benchmarks
   - Populate `TEST_RESULTS.md` and `FINAL_IMPLEMENTATION_REPORT.md`
