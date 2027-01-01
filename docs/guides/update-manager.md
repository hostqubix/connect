# Update Manager

HostQubix Connect manages updates entirely in Node.js (`src/server/updates/manager.ts`).

## Commands

- `connect update` — Check live npm registry and update when a newer version is available.
- `connect update --check` / `connect check-update` — Check without installing or creating backups.
- `connect updates` — Show installed version, policy, last state, and update commands.
- `connect update --dry-run` — Preview update plan without mutating state.
- `connect update status [--json]` — Inspect persisted update state and verification details.
- `connect update history` — View previous update attempts.
- `connect update logs` — Read `updater.log`.
- `connect update retry` / `connect update resume` — Retry an interrupted or failed update.
- `connect update cancel` — Clear a stale lock and mark state `CANCELLED`.
- `connect update rollback` — Reinstall the recorded previous version with confirmation.
- `connect update doctor` — Diagnose installed version, install method, lock status, and npm binary.

## Strict Post-Install Verification

Before marking an update `COMPLETED`, the detached updater verifies:

1. Installed `package.json` identity (`@hostqubix/connect`) and exact version match.
2. Exact compiled CLI entrypoint (`<installPath>/dist/cli/index.js --version`) returns `exit 0` and exact target version stdout.
3. Checks for shadowed `connect` executables elsewhere on `PATH`.
4. Restarts previously running supervisor only if it was active before the update.

If any required verification fails, the update enters `FAILED` (never falsely `COMPLETED`) with recovery instructions.
