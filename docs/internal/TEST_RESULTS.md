# HostQubix Connect — Test Results

**Date:** 2027-01-01  
**Environment:** macOS (Darwin ARM64), Node.js `v26.15.1`, npm `11.21.3`

## Summary

| Check | Command | Status | Details |
|---|---|---|---|
| TypeScript Check | `npm run typecheck` | **PASS** | 0 errors |
| ESLint | `npm run lint` | **PASS** | 0 errors, 0 warnings |
| Vitest Full Suite | `npm test` | **PASS** | 12/12 test files, 64/64 tests (2.23s) |
| Production Build | `npm run build` | **PASS** | 55 Next.js routes (incl. `/help`) + 10 esbuild bundles (`dist/cli/index.js`) |
| Docs Validation | `node dist/cli/index.js docs validate` | **PASS** | 164 Markdown files, 0 errors (0 broken links, 0 missing images, 0 secrets) |
| Docs Static HTML Build | `node dist/cli/index.js docs build --strict` | **PASS** | 165 static HTML pages in `docs/.vitepress/dist/` |
| Docs Doctor | `node dist/cli/index.js docs doctor` | **PASS** | 7/7 checks PASS |
| Package Tarball Validation | `npm pack --dry-run` | **PASS** | `@hostqubix/connect@1.4.0` (7.6 MB packed, 33.0 MB unpacked, 1121 files) |
| CLI Smoke Tests | `dist/cli/index.js` (`--version`, `--help`, `docs doctor`, `release check`, `release --dry-run`, `service doctor`, `update doctor`, `github doctor`) | **PASS** | Verified real output |
| Playwright E2E (App & Docs) | `tests/e2e/app.spec.ts`, `tests/e2e/docs.spec.ts` | **NOT TESTED** | Playwright Chromium browsers not installed locally (`~/Library/Caches/ms-playwright` absent); CI configured |
| Screenshot Capture Pipeline | `scripts/capture-screenshots.mjs` | **NOT TESTED** | Requires Playwright Chromium browser binary installation |
| Live Windows / Linux Native Services | `connect service install` | **NOT TESTED** | Workstation is macOS ARM64; XML/systemd generators verified via unit tests |
| Live Docker Integration | `connect docker status` | **NOT TESTED** | `docker` binary not installed on workstation |
| Live GitHub CLI / Pages Deployment | `connect docs deployment` | **NOT TESTED** | `gh` CLI not installed; requires explicit owner authorization |
| Live npm Registry Publication | `publish-npm.yml` | **NOT TESTED** | Requires explicit owner authorization and `LICENSE` file |

## Unit & Security Test Breakdown

- `tests/unit/versioning-and-release.test.ts` — 7 tests (PASS)
- `tests/unit/services-and-runtime.test.ts` — 6 tests (PASS)
- `tests/unit/cli-and-docs.test.ts` — 4 tests (PASS)
- `tests/unit/encryption-and-redaction.test.ts` — 8 tests (PASS)
- `tests/unit/validation-and-totp.test.ts` — 5 tests (PASS)
- `tests/unit/corrections.test.ts` — 6 tests (PASS)
- `tests/unit/tunnel-connector-lifecycle.test.ts` — 6 tests (PASS)
- `tests/unit/project-detector.test.ts` — 2 tests (PASS)
- `tests/security/security.test.ts` — 4 tests (PASS)
- `tests/security/v130-hardening.test.ts` — 7 tests (PASS)
- `tests/security/v140-improvements.test.ts` — 2 tests (PASS)
- `tests/integration/core-flows.test.ts` — 7 tests (PASS)
