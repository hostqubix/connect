# HostQubix Connect — Testing Strategy & Results

## Test Suites

- `tests/unit/` — Encryption (AES-256-GCM, IV randomness, AAD, tampering, rotation, key backup), redaction (headers, nested JSON, query params, URLs, multipart, unparseable JSON, excluded paths), validation/SSRF/path-traversal, RFC 6238 TOTP & password strength, project framework detection.
- `tests/integration/` — Full temp SQLite migrations, transactional single-run setup, Argon2id auth & CSRF & recovery codes, mocked Cloudflare API server + retry/attempt logging + secret redaction, automatic resource discovery & sync reconciliation, persistent background job atomic claim/dedup, HTTP health monitoring + incident open/resolve + uptime stats, streaming reverse proxy gateway + open-proxy rejection + redacted encrypted payload capture, WAL-consistent SQLite backups + SHA-256 verification + retention cleanup.
- `tests/security/` — DNS rebinding Host/Origin checks, SQL LIKE escaping, PEM/JWT redaction, SSRF protocol/metadata blocking.
- `tests/e2e/` — Playwright specs (`pnpm test:e2e`) verifying uninitialized redirect to `/setup` and `/api/health`.

## Verification Status

Executed on macOS (Darwin ARM64), Node.js `v26.15.1`, pnpm `12.31.0`:

- `tsc --noEmit`: **PASS** (0 errors)
- `eslint src processes scripts tests`: **PASS** (0 errors, 4 pre-existing `no-explicit-any` warnings)
- `vitest run`: **PASS** (7/7 test files, 37/37 tests, 2.16s — includes `tests/unit/tunnel-connector-lifecycle.test.ts`)
- Real live Cloudflare Tunnel E2E test (`connect-e2e-myct0mxc.ghostcompiler.in`): **PASS** (created tunnel → configured ingress → created proxied CNAME → started managed `cloudflared` `2026.12.2` → edge registered in ~1.5s, status `healthy`, 2 connections → HTTPS `GET /verify` returned HTTP 200 with exact origin JSON marker → graceful stop verified → temporary DNS record, remote tunnel, token file, log file, and DB rows cleaned up)
- `next build && node scripts/build-processes.mjs`: **PASS** (51 Next.js 16.5.3 routes + 9 esbuild bundles in `dist/`)
- `pnpm test:e2e`: Spec created (`tests/e2e/app.spec.ts`); requires Playwright Chromium browser installation and live server to execute.
