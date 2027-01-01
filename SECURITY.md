# Connect — Security Policy & Architecture

## v1.4.0 Security Additions

- **Fail-closed gateway protection rules:** Enabled rules with missing credentials (`basic_auth`), empty/malformed IP allowlists (`ip_allowlist`), invalid rate limits (`rate_limit`), or unknown rule types now return `403`/`500` rather than failing open.
- **Strict Cloudflare API response validation:** Malformed/truncated HTTP `200` responses throw `MALFORMED_RESPONSE`, and non-array list results throw `INVALID_LIST_RESPONSE` instead of silently returning empty collections.
- **Complete 2FA management API & UI (`/api/auth/2fa`):** Password-gated TOTP enrollment (QR + secret), 6-digit verification, single-use recovery code generation/regeneration, and password-protected disable.

## v1.3.0 Security Hardening Summary

- **Reverse proxy isolation:** Incoming request targets must be origin-form (`validateOriginRequestTarget`); absolute-form/protocol-relative/CRLF/backslash targets are rejected with HTTP `400`. Configured origin protocol/host/port are enforced strictly and cloud metadata IPs are blocked.
- **Endpoint-aware secret redaction:** `redactCloudflarePayload()` redacts raw string `result` tokens returned by `/cfd_tunnel/:id/token` and token/secret fields on tunnel create & OAuth endpoints. `scrubLeakedApiRequestLogs()` runs automatically on worker startup to remediate any historically exposed plaintext tokens without altering credentials.
- **Webhook enforcement:** Signature verification (HMAC-SHA256, GitHub, Stripe with ±300s timestamp replay tolerance) is strictly enforced **before** forwarding or side effects; invalid/missing/expired signatures return HTTP `401`. Forwarding destinations are validated via `validateOutboundUrl()`, signing secrets are required when verification is enabled, and webhook payloads are capped at `256 KiB` (`413`).
- **WebSocket parity:** Upgrade requests pass target validation, `checkEndpointProtection()` (Basic auth, IP allowlist, rate limit, signed links), TLS (`tls.connect` with `verifyOriginTls`) for `https:`/`wss:` upstreams, CRLF header stripping, idle timeouts, and graceful socket cleanup.
- **Auth, RBAC, CSRF, CSP & SSE:** Atomic recovery-code consumption and TOTP replay-counter updates; bounded in-memory login rate limiter; IPv6-safe Host & Origin validation; CSRF protection on `/api/auth/logout`; production CSP without `'unsafe-eval'`; `projects.execute` RBAC on `/api/devtools` mutations and `/api/traffic` replay; `settings.manage` on `/api/observability` mutations; SQL `LIKE` escaping; SSE cursor pagination with per-tick session revalidation.

## Security Controls Implemented

1. **Authentication & Session Security**
   - Passwords hashed with Argon2id (`@node-rs/argon2`). No default administrator credentials exist.
   - Database-backed opaque sessions with SHA-256 hashed tokens stored in SQLite; cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when served over HTTPS.
   - Per-IP and per-account failed login rate limiting.
   - Session rotation on login and password change; explicit session revocation.
   - Single-use hashed recovery codes and optional TOTP (RFC 6238) two-factor authentication.
   - Role-based and permission-based server-side authorization (`owner`, `administrator`, `viewer`, plus granular permissions for credentials, Cloudflare mutations, process execution, payload viewing, exports, backups, and reset).

2. **Encryption & Key Management**
   - AES-256-GCM field-level encryption with random 96-bit IVs, 128-bit auth tags, key IDs, version tags, and Associated Authenticated Data (AAD).
   - Encryption master key stored **outside SQLite** (OS keychain when available; `0600` key file fallback in app data `credentials/`).
   - Key rotation supported via versioned `encryption_key_metadata` and re-encryption helper.
   - Note: Ordinary SQLite files are **not** full-disk encrypted at rest; only sensitive credential and payload columns are encrypted at the application layer.

3. **Centralized Redaction**
   - All logs (Cloudflare API, gateway traffic, health checks, process, audit, security) pass through `src/server/security/redaction.ts` before persistence.
   - Redacts `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, API keys, Cloudflare tokens, OAuth tokens/codes/secrets/verifiers, tunnel tokens, passwords, session IDs, OTPs, private keys, encryption keys, recovery codes, Access JWTs, payment cards, and configured sensitive JSON paths/query params using `[REDACTED]`.

4. **Network, SSRF & Proxy Safety**
   - `connect-web` and `connect-gateway` bind to `127.0.0.1` by default.
   - Management API validates `Host` and `Origin` headers and requires CSRF token header on state-changing requests.
   - Gateway matches routes strictly against database-configured `gateway_routes`; never acts as an open proxy.
   - Outbound probes (health checks, API client, webhook forwarding, replay) block cloud metadata IPs (`169.254.169.254`, `fd00:ec2::254`, etc.) and validate redirect targets against resolved IPs to mitigate DNS rebinding and redirect-based SSRF. Non-local API client requests require explicit opt-in.
   - Never trusts arbitrary `X-Forwarded-For` / `CF-Connecting-IP` headers outside trusted tunnel ingress context.

5. **Process & Command Execution Safety**
   - All child processes use `child_process.spawn` with explicit argument arrays and `shell: false`.
   - Never concatenates user input into shell commands.
   - Connector tokens stored in protected (`0600`) files where supported rather than CLI arguments.
   - Project path validation rejects traversal (`..`) and resolves symlinks safely.
   - Management app never runs globally as root/Administrator.

6. **XSS & Content Safety**
   - Captured HTTP headers and request/response bodies are rendered strictly as escaped text inside `<pre>`/`<code>` viewers. Captured HTML/JS is never executed in the dashboard.
   - Strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

## Known Security Limitations
- If `HOSTQUBIX_KEY_FILE` fallback is used on a headless host without OS keychain, security relies on OS user filesystem permissions (`0600`).
- Local development HTTP origins on loopback are permitted by default for health checks/replay/forwarding; exposing debug-enabled dev servers via Cloudflare Tunnels displays warnings and should be protected with Access, Basic auth, or IP allowlists.
