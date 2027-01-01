# Startup Issues

If HostQubix Connect fails to start or reports `DEGRADED` / `FAILED`, inspect status and component logs:

```bash
connect status
connect doctor
connect logs --component web
connect logs --component gateway
connect logs --component worker
```

## Safe Automatic Repair

Run safe idempotent initialization and service-path repair:

```bash
connect repair
```

Or run doctor with safe auto-fix:

```bash
connect doctor --fix
```

## Missing `better-sqlite3-<hash>` External Module Error

Earlier builds generated with Next.js Turbopack could emit hashed external module references (`Cannot find module 'better-sqlite3-90e2652d1716b047'`) in SSR chunks on global npm installs. Connect now builds its production web server using `next build --webpack`, which avoids hashed external module references. Upgrade to the latest version if you encounter this error:

```bash
npm install -g @hostqubix/connect@latest
```

## Runtime Reports `DEGRADED` Instead of `READY`

Connect only reports `READY` when:

1. Installation integrity and `drizzle/` migrations are resolved relative to the installed package.
2. SQLite opens and passes `PRAGMA integrity_check`.
3. The persistent queue responds.
4. `GET http://127.0.0.1:<webPort>/api/health` returns HTTP `200` with `status: "ok"`.
5. The Gateway port is listening.

## Temporary `command not found: connect` During Self-Updates

When `npm install -g` replaces an existing global package, npm briefly unlinks the previous binary before linking the new version. Connect's detached Node.js updater invokes `node <installPath>/dist/cli/index.js --version` directly during verification and does not rely on `PATH`. Wait a few seconds after an update for the global symlink to reappear.
