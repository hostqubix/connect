# Connect — Testing Strategy & Results

## Test Suites

- `tests/unit/` — Encryption (AES-256-GCM, IV randomness, AAD, tampering, rotation, key backup), redaction (headers, nested JSON, query params, URLs, multipart, unparseable JSON, excluded paths), validation/SSRF/path-traversal, RFC 6238 TOTP & password strength, project framework detection.
- `tests/integration/` — Full temp SQLite migrations, transactional single-run setup, Argon2id auth & CSRF & recovery codes, mocked Cloudflare API server + retry/attempt logging + secret redaction, automatic resource discovery & sync reconciliation, persistent background job atomic claim/dedup, HTTP health monitoring + incident open/resolve + uptime stats, streaming reverse proxy gateway + open-proxy rejection + redacted encrypted payload capture, WAL-consistent SQLite backups + SHA-256 verification + retention cleanup.
- `tests/security/` — DNS rebinding Host/Origin checks, SQL LIKE escaping, PEM/JWT redaction, SSRF protocol/metadata blocking.
- `tests/e2e/` — Playwright specs (`pnpm test:e2e`) verifying uninitialized redirect to `/setup` and `/api/health`.

## Verification Status

Executed on macOS (Darwin ARM64), Node.js `v26.15.1`, pnpm `12.31.0`:

- `tsc --noEmit`: **PASS** (0 errors)
- `eslint src processes scripts tests`: **PASS** (0 errors, 0 warnings)
- `vitest run --coverage`: **PASS** (9/9 test files, 47/47 tests, 2.33s; overall line coverage **54.22%** — critical modules: `storage/maintenance.ts` 96.42%, `auth/setup.ts` 95.34%, `database/migrate.ts` 92.85%, `encryption/service.ts` 92.39%, `auth/totp.ts` 90.19%, `database/client.ts` 87.80%, `auth/password.ts` 85.00%, `security/validation.ts` 75.96%, `cloudflare/errors.ts` 75.00%, `security/redaction.ts` 72.85%, `jobs/queue.ts` 70.68%, `gateway/proxy.ts` 64.70%)
- `next build && node scripts/build-processes.mjs`: **PASS** (54 Next.js 16.5.3 routes + 9 esbuild bundles in `dist/`)
- Real live Cloudflare Tunnel E2E test (`connect-e2e-myct0mxc.ghostcompiler.in`): **PASS** (verified in v1.2.1; edge registered in ~1.5s, HTTPS `GET /verify` returned HTTP 200 with exact origin marker, clean teardown)
- `pnpm test:e2e`: Spec ready in `tests/e2e/app.spec.ts`; executes automatically on GitHub Actions CI (`ubuntu-latest` Playwright Chromium).
