# HostQubix Connect — Security Audit

**Date:** 2027-01-01  
**Scope:** Existing v1.4.0 codebase + planned CLI, service, updater, release, and documentation subsystems.

## 1. Verified Existing Controls
- **Encryption:** AES-256-GCM with random 96-bit IVs, 128-bit auth tags, key IDs, version tags, and AAD (`src/server/encryption/service.ts`). Master key stored outside SQLite (`0600` key file or macOS Keychain / Linux Secret Service).
- **Redaction:** Centralized recursive redaction (`src/server/security/redaction.ts`), endpoint-aware Cloudflare token redaction, and historical log scrub on worker startup.
- **Proxy & SSRF:** Origin-form request target validation, strict upstream origin enforcement, cloud metadata IP blocking, fail-closed gateway protection rules, RFC 7230 hop-by-hop stripping, bounded rate/log queues.
- **Webhooks:** Pre-forwarding HMAC-SHA256 / GitHub / Stripe (±300s replay tolerance) signature verification, 256 KiB payload cap, outbound URL validation.
- **Auth & Management API:** Argon2id hashing, DB-backed opaque SHA-256 hashed sessions, CSRF validation on mutations, IPv6-safe Host/Origin validation, TOTP 2FA with atomic replay counter & single-use recovery codes, RBAC permissions, CSP without `'unsafe-eval'` in production.
- **Process Safety:** `child_process.spawn` with `shell: false` and argument arrays; `commandBinarySchema` rejects shell metacharacters.

## 2. New Security Considerations & Findings

| ID | Priority | Area | Finding / Requirement | Mitigation Plan |
|---|---|---|---|---|
| SEC-01 | P0 | Docs / Public Build | Internal audit reports & potential secrets must never be published via GitHub Pages | Exclude `internal/**` in VitePress `srcExclude`, add regex secret scanner to `docs validate` |
| SEC-02 | P0 | CI / Release | PRs must never publish npm packages or deploy production GitHub Pages | Gate `docs.yml` deploy job to authorized default branch / release tag; use OIDC trusted publishing in `publish-npm.yml` |
| SEC-03 | P0 | CLI / Credentials | GitHub/npm/Cloudflare tokens must never be embedded in package, logs, or config | Use env/keychain/CLI auth stores; exclude `.env*`, `*.sqlite`, `*.key` from `package.json` `files` |
| SEC-04 | P1 | Native Services | No silent privilege elevation; safe handling of spaces/Unicode in paths | Default to `--user` mode; require explicit `--system` flag; quote/XML-escape service paths properly |
| SEC-05 | P1 | Local Domains / Certs | Hosts file & OS trust store modifications require explicit user consent | Never modify `/etc/hosts` or trust stores without explicit approval flag/confirmation |
| SEC-06 | P1 | Backup Restore | Restoring an arbitrary file could corrupt DB or traverse directories | Validate path, SQLite header & `PRAGMA integrity_check`, and create recovery backup before restore |
| SEC-07 | P1 | Updates | Package replacement must not corrupt data or silently run unverified downgrades | Store update lock/state outside install dir, create backup first, verify integrity, forbid blind incompatible downgrades |
| SEC-08 | P2 | Auth Model vs Spec | Spec requests single-user local-first with no mandatory login; existing repo has setup/login + 2FA | Preserve existing hardened auth/2FA flows (do not delete working security features/tests) and document clearly |
| SEC-09 | P2 | License Metadata | No `LICENSE` file exists in repository | Do not invent a legal license; report as pending owner decision |
| SEC-10 | P2 | Package Dependencies | Check `npm audit` once `node_modules` is installed | Run security checks and record exact findings in `TEST_RESULTS.md` |
