# Update Issues & Recovery

## Incorrect Version Reported After Updating (`v1.4.1`)

In `@hostqubix/connect@1.4.1`, `src/config/constants.ts` contained a hardcoded `APP_VERSION = '1.4.0'`, so the compiled CLI continued reporting `1.4.0` even after npm installed `1.4.1`.

### One-Time Recovery to `1.4.2+`

Because the old `v1.4.1` updater only checked exit code `0`, run a one-time direct upgrade:

```bash
npm install -g @hostqubix/connect@latest
connect --version
connect doctor
```

All user data (SQLite database, encryption keys, credentials, tunnels, projects, backups, and native services) is stored outside the npm package directory and is preserved automatically.

## Multiple Global Installations (`PATH` Shadowing)

If `connect --version` differs from `npm view @hostqubix/connect version`:

```bash
which -a connect
npm root -g
```

Remove outdated duplicate global installations so only one `connect` executable remains on `PATH`.

## Temporary `command not found: connect` During Update

Standard `npm install -g` briefly unlinks the global `connect` binary while replacing the package. If interrupted mid-install, re-run:

```bash
npm install -g @hostqubix/connect@latest
```

## Stale Update Lock

If a previous updater crashed before releasing its lock:

```bash
connect update doctor
connect update cancel
connect update retry
```
